import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs as nodeParseArgs } from 'node:util';
import { loadConfig } from '../config/runtime.mjs';
import { sha256 } from '../core/crypto.mjs';
import { installOnnxOcrModels } from '../extract/ocr-models.mjs';
import { DocumentManager } from '../runtime/document-manager.mjs';
import { verifyAttestation } from '../verify/attestation.mjs';

export const CLI_SUBCOMMANDS = new Set([
    'setup', 'inspect', 'search', 'read', 'table', 'crop', 'verify', 'gate', 'ocr',
]);

const VALID_CLIENTS = new Set(['claude-code', 'claude-desktop', 'cursor', 'codex', 'vscode']);
const VALID_CACHE_MODES = new Set(['persistent', 'ephemeral', 'none']);
const VALID_VERIFY_PROVIDERS = new Set(['auto', 'deterministic', 'jev', 'gemini-decisions', 'openai-compat']);

const COMMON_FILE_OPTIONS = {
    'cache-mode': { type: 'string' },
    'allow-remote': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
};

const SUBCOMMAND_OPTIONS = {
    setup: {
        client: { type: 'string' },
        'allow-root': { type: 'string' },
    },
    ocr: {
        dir: { type: 'string' },
    },
    gate: {
        input: { type: 'string' },
        key: { type: 'string' },
        claim: { type: 'string' },
        'max-age-ms': { type: 'string' },
        'allow-unsigned': { type: 'boolean', default: false },
        strict: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
    },
    inspect: {
        ...COMMON_FILE_OPTIONS,
    },
    search: {
        ...COMMON_FILE_OPTIONS,
        query: { type: 'string' },
        page: { type: 'boolean', default: false },
        phrase: { type: 'boolean', default: false },
        compact: { type: 'boolean', default: false },
        recursive: { type: 'boolean', default: false },
    },
    read: {
        ...COMMON_FILE_OPTIONS,
        pages: { type: 'string' },
        markdown: { type: 'boolean', default: false },
        compact: { type: 'boolean', default: false },
        full: { type: 'boolean', default: false },
    },
    table: {
        ...COMMON_FILE_OPTIONS,
        element: { type: 'string' },
        compact: { type: 'boolean', default: false },
        full: { type: 'boolean', default: false },
    },
    crop: {
        ...COMMON_FILE_OPTIONS,
        page: { type: 'string' },
        bbox: { type: 'string' },
        format: { type: 'string' },
        'max-dim': { type: 'string' },
        out: { type: 'string' },
    },
    verify: {
        ...COMMON_FILE_OPTIONS,
        claim: { type: 'string' },
        elements: { type: 'string' },
        provider: { type: 'string' },
        'verify-provider': { type: 'string' },
        'allow-remote-verify': { type: 'boolean', default: false },
        threshold: { type: 'string' },
        strict: { type: 'boolean', default: false },
    },
};

function parseSubcommandArgs(subcommand, argv) {
    const options = SUBCOMMAND_OPTIONS[subcommand];
    if (!options) {
        throw new Error(`Unknown CLI subcommand: ${subcommand}`);
    }
    const { values, positionals } = nodeParseArgs({
        args: argv,
        options,
        allowPositionals: true,
        strict: true,
    });
    return { positional: positionals, flags: values };
}

function parsePagesSpec(spec) {
    if (spec === undefined) return undefined;
    const raw = String(spec).trim();
    if (!raw) {
        throw new Error('--pages requires a positive page number or range (e.g. 1 or 1,3-5).');
    }
    const pages = new Set();
    for (const part of raw.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) {
            throw new Error(`Invalid empty segment in --pages "${spec}".`);
        }
        const range = /^(\d+)-(\d+)$/.exec(trimmed);
        if (range) {
            const start = Number(range[1]);
            const end = Number(range[2]);
            if (start < 1 || end < 1) {
                throw new Error(`Invalid --pages range "${trimmed}": page numbers must be >= 1.`);
            }
            for (let p = Math.min(start, end); p <= Math.max(start, end); p += 1) pages.add(p);
        } else if (/^\d+$/.test(trimmed)) {
            const p = Number(trimmed);
            if (p < 1) {
                throw new Error(`Invalid --pages value "${trimmed}": page numbers must be >= 1.`);
            }
            pages.add(p);
        } else {
            throw new Error(`Invalid --pages value "${trimmed}". Expected positive integers or ranges like 1,3-5.`);
        }
    }
    if (!pages.size) {
        throw new Error(`Invalid --pages value "${spec}".`);
    }
    return [...pages].sort((a, b) => a - b);
}

function parseBboxSpec(spec) {
    if (spec === undefined) return undefined;
    const parts = String(spec).split(',').map(s => s.trim()).map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
        throw new Error('--bbox requires four finite numbers: x,y,width,height');
    }
    const [x, y, width, height] = parts;
    if (x < 0 || y < 0 || width <= 0 || height <= 0) {
        throw new Error('--bbox requires x >= 0, y >= 0, width > 0, and height > 0.');
    }
    return { x, y, width, height };
}

function parseThreshold(raw) {
    if (raw === undefined) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0.5 || value > 0.99) {
        throw new Error('--threshold must be a finite number between 0.5 and 0.99.');
    }
    return value;
}

function parseMaxAgeMs(raw) {
    if (raw === undefined) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
        throw new Error('--max-age-ms must be a finite non-negative number.');
    }
    return value;
}

async function withManagerForFile(pdfArg, flags, callback) {
    const isHttps = /^https:\/\//i.test(pdfArg);
    const isHttp = /^http:\/\//i.test(pdfArg);
    if (isHttp) {
        throw new Error('Insecure http:// URLs are not supported; pass an https:// URL with --allow-remote.');
    }
    if (isHttps && !flags['allow-remote']) {
        throw new Error('Remote HTTPS PDFs require --allow-remote.');
    }
    const cacheMode = flags['cache-mode'] || 'persistent';
    if (!VALID_CACHE_MODES.has(cacheMode)) {
        throw new Error('--cache-mode must be persistent, ephemeral, or none.');
    }
    const resolved = isHttps ? pdfArg : path.resolve(pdfArg);
    const config = loadConfig({
        allowRoots: isHttps ? [] : [path.dirname(resolved)],
        cacheMode,
        ...(flags['allow-remote-verify'] ? { verifyAllowRemote: true } : {}),
    });
    const manager = await new DocumentManager(config).init();
    try {
        return await callback(manager, resolved);
    } finally {
        await manager.close();
    }
}

function buildSetupSnippet(client, allowRoot) {
    if (client === 'vscode') {
        const args = ['-y', 'pdf-decompiler', '--mcp'];
        if (allowRoot) {
            args.push('--allow-root', path.resolve(allowRoot));
        }
        return JSON.stringify({
            servers: {
                'pdf-decompiler': {
                    type: 'stdio',
                    command: 'npx',
                    args,
                },
            },
        }, null, 2);
    }
    const root = path.resolve(allowRoot || process.cwd());
    const baseEntry = {
        command: 'npx',
        args: ['-y', 'pdf-decompiler', 'mcp', '--allow-root', root],
    };
    if (client === 'codex') {
        return [
            '[mcp_servers.pdf-decompiler]',
            'command = "npx"',
            `args = ["-y", "pdf-decompiler", "mcp", "--allow-root", ${JSON.stringify(root)}]`,
        ].join('\n');
    }
    if (client === 'claude-code') {
        return `claude mcp add pdf-decompiler -- npx -y pdf-decompiler mcp --allow-root ${JSON.stringify(root)}`;
    }
    return JSON.stringify({ mcpServers: { 'pdf-decompiler': baseEntry } }, null, 2);
}

export async function runCliCommand(subcommand, rest) {
    const { positional, flags } = parseSubcommandArgs(subcommand, rest);

    if (subcommand === 'setup') {
        const client = String(flags.client || 'claude-desktop').toLowerCase();
        if (!VALID_CLIENTS.has(client)) {
            throw new Error(`Unsupported --client "${client}". Expected one of: ${[...VALID_CLIENTS].join(', ')}.`);
        }
        const snippet = buildSetupSnippet(client, flags['allow-root'] || positional[0]);
        process.stdout.write(`${snippet}\n`);
        return 0;
    }

    if (subcommand === 'ocr') {
        const action = positional[0];
        if (action !== 'install') {
            throw new Error('Usage: pdf-decompiler ocr install [--dir <path>]');
        }
        const installed = await installOnnxOcrModels(flags.dir || null);
        process.stdout.write(`${JSON.stringify(installed, null, 2)}\n`);
        return 0;
    }

    if (subcommand === 'gate') {
        const raw = flags.input
            ? await fs.readFile(path.resolve(flags.input), 'utf8')
            : await new Promise(resolve => {
                const chunks = [];
                process.stdin.on('data', c => chunks.push(c));
                process.stdin.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
            });
        const secret = flags.key || process.env.PDF_DECOMPILER_ATTESTATION_KEY || '';
        const allowUnsigned = Boolean(flags['allow-unsigned']);
        if (!secret && !allowUnsigned) {
            throw new Error('PDF_DECOMPILER_ATTESTATION_KEY (or --key) is required for `gate` verification. Pass --allow-unsigned only for local unsigned checks.');
        }
        const maxAgeMs = parseMaxAgeMs(flags['max-age-ms']);
        const parsed = JSON.parse(raw);
        const unwrap = item => item?.attestation ?? item?.data?.attestation ?? item;
        const list = (Array.isArray(parsed) ? parsed : [parsed]).map(unwrap);
        const verifyOpts = {
            requireSupported: true,
            ...(flags.claim !== undefined ? { claim: flags.claim } : {}),
            ...(maxAgeMs !== undefined ? { maxAgeMs } : {}),
        };
        const results = list.map(att => {
            if (secret) {
                return verifyAttestation(att, secret, verifyOpts);
            }
            if (!att || typeof att !== 'object') {
                return { valid: false, reason: 'missing_attestation', verdict: null };
            }
            if (flags.claim !== undefined && sha256(String(flags.claim).trim()) !== att.claimSha256) {
                return { valid: false, reason: 'claim_mismatch', verdict: att.verdict || null };
            }
            if (maxAgeMs !== undefined) {
                const issuedMs = typeof att.issuedAt === 'string' ? Date.parse(att.issuedAt) : NaN;
                if (!Number.isFinite(issuedMs) || (Date.now() - issuedMs) > maxAgeMs) {
                    return { valid: false, reason: 'attestation_expired', verdict: att.verdict || null };
                }
            }
            return {
                valid: att.verdict === 'supported',
                reason: att.verdict === 'supported' ? null : `verdict_${att.verdict || 'missing'}`,
                verdict: att.verdict || null,
            };
        });
        const allValid = results.length > 0 && results.every(r => r.valid);
        process.stdout.write(`${JSON.stringify({ ok: allValid, results }, null, 2)}\n`);
        return allValid ? 0 : 2;
    }

    const pdfArg = positional[0];
    if (!pdfArg) {
        throw new Error(`Missing <pdf> argument for "${subcommand}". Run \`pdf-decompiler --help\` for usage.`);
    }

    if (subcommand === 'inspect') {
        const info = await withManagerForFile(pdfArg, flags, (manager, source) => manager.documentInfo({ source }));
        if (flags.json) {
            process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
        } else {
            process.stdout.write([
                `Document: ${info.documentId}`,
                `Pages: ${info.totalPages} (processed: ${info.processedPages})`,
                `Title: ${info.metadata?.title || '(untitled)'}`,
                `Elements: blocks=${info.counts.block}, tables=${info.counts.table}, figures=${info.counts.figure}, links=${info.counts.link}`,
                `Warnings: ${info.warnings.length}`,
            ].join('\n') + '\n');
        }
        return 0;
    }

    if (subcommand === 'search') {
        const query = positional.slice(1).join(' ') || flags.query;
        if (!query) throw new Error('Usage: pdf-decompiler search <pdf> <query> [--page] [--phrase] [--json]');
        const res = await withManagerForFile(pdfArg, flags, (manager, source) => manager.search({
            source,
            query,
            strategy: flags.phrase ? 'phrase' : 'full_text',
            granularity: flags.page ? 'page' : 'element',
            citationDetail: 'compact',
        }));
        if (flags.json) {
            process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        } else {
            for (const hit of res.results) {
                process.stdout.write(`[${hit.id} p.${hit.page} score=${hit.score.toFixed(2)}] ${hit.snippet.replace(/\s+/g, ' ').slice(0, 180)}\n`);
            }
            if (!res.results.length) process.stdout.write('No matches found.\n');
        }
        return 0;
    }

    if (subcommand === 'read') {
        const pages = parsePagesSpec(flags.pages) || [1];
        const outputFormat = flags.markdown ? 'markdown' : 'structured';
        const compact = Boolean(flags.compact) && !flags.full;
        const res = await withManagerForFile(pdfArg, flags, (manager, source) => manager.getPages({
            source,
            pages,
            mode: 'text',
            outputFormat,
            ...(compact && outputFormat === 'structured' ? { detail: 'compact' } : {}),
            ...(compact && outputFormat === 'markdown' ? { citationDetail: 'compact' } : {}),
        }));
        if (flags.json || outputFormat === 'structured') {
            process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        } else {
            process.stdout.write(`${res.markdown}\n`);
        }
        return 0;
    }

    if (subcommand === 'table') {
        const elementId = positional[1] || flags.element;
        if (!elementId) throw new Error('Usage: pdf-decompiler table <pdf> <elementId> [--compact|--full] [--json]');
        const tableDetail = flags.compact && !flags.full ? 'compact' : 'full';
        const res = await withManagerForFile(pdfArg, flags, (manager, source) => manager.getElement({
            source,
            elementId,
            tableDetail,
        }));
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return 0;
    }

    if (subcommand === 'crop') {
        const rawPage = positional[1] ?? flags.page ?? '1';
        const page = Number(rawPage);
        if (!Number.isInteger(page) || page < 1) {
            throw new Error(`Invalid page number "${rawPage}" for crop; expected a positive integer >= 1.`);
        }
        const bbox = parseBboxSpec(flags.bbox);
        const format = flags.format === undefined ? 'png' : flags.format;
        if (!['png', 'jpeg'].includes(format)) {
            throw new Error(`Invalid --format "${format}" for crop; expected png or jpeg.`);
        }
        let maxDimension = 1200;
        if (flags['max-dim'] !== undefined) {
            maxDimension = Number(flags['max-dim']);
            if (!Number.isInteger(maxDimension) || maxDimension < 64 || maxDimension > 4096) {
                throw new Error('--max-dim must be an integer between 64 and 4096.');
            }
        }
        const asset = await withManagerForFile(pdfArg, flags, (manager, source) => manager.renderPage({
            source,
            page,
            ...(bbox ? { bbox } : {}),
            format,
            maxDimension,
        }));
        const outFile = path.resolve(flags.out || `crop-p${page}.${format === 'jpeg' ? 'jpg' : 'png'}`);
        await fs.writeFile(outFile, Buffer.from(asset.data, 'base64'));
        process.stdout.write(`${JSON.stringify({ outFile, width: asset.width, height: asset.height, mimeType: asset.mimeType, sha256: asset.sha256 }, null, 2)}\n`);
        return 0;
    }

    if (subcommand === 'verify') {
        const claim = flags.claim;
        const elementIds = String(flags.elements || '').split(',').map(s => s.trim()).filter(Boolean);
        if (!claim || !elementIds.length) {
            throw new Error('Usage: pdf-decompiler verify <pdf> --claim "..." --elements id1,id2 [--verify-provider auto|deterministic|jev|gemini-decisions|openai-compat] [--allow-remote-verify] [--threshold 0.75]');
        }
        const provider = flags['verify-provider'] || flags.provider || 'auto';
        if (!VALID_VERIFY_PROVIDERS.has(provider)) {
            throw new Error(`Unsupported verification provider "${provider}". Expected one of: ${[...VALID_VERIFY_PROVIDERS].join(', ')}.`);
        }
        const threshold = parseThreshold(flags.threshold);
        const allowRemoteVerify = Boolean(flags['allow-remote-verify']);
        const res = await withManagerForFile(pdfArg, flags, (manager, source) => manager.verifyClaim({
            source,
            claim,
            elementIds,
            provider,
            ...(threshold !== undefined ? { threshold } : {}),
            ...(allowRemoteVerify ? { _providerOptions: { allowRemote: true } } : {}),
        }));
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return res.verdict === 'supported' ? 0 : 2;
    }

    throw new Error(`Unknown CLI subcommand: ${subcommand}`);
}
