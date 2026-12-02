import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../config/runtime.mjs';
import { installOnnxOcrModels } from '../extract/ocr-models.mjs';
import { DocumentManager } from '../runtime/document-manager.mjs';
import { verifyAttestation } from '../verify/attestation.mjs';

export const CLI_SUBCOMMANDS = new Set([
    'setup', 'inspect', 'search', 'read', 'table', 'crop', 'verify', 'gate', 'ocr',
]);

function parseFlagArgs(argv) {
    const positional = [];
    const flags = {};
    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i];
        if (arg.startsWith('--')) {
            const eq = arg.indexOf('=');
            if (eq !== -1) {
                flags[arg.slice(2, eq)] = arg.slice(eq + 1);
            } else if (argv[i + 1] && !argv[i + 1].startsWith('--')) {
                flags[arg.slice(2)] = argv[++i];
            } else {
                flags[arg.slice(2)] = true;
            }
        } else {
            positional.push(arg);
        }
    }
    return { positional, flags };
}

function parsePagesSpec(spec) {
    if (!spec) return undefined;
    const pages = new Set();
    for (const part of String(spec).split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const range = /^(\d+)-(\d+)$/.exec(trimmed);
        if (range) {
            const start = Number(range[1]);
            const end = Number(range[2]);
            for (let p = Math.min(start, end); p <= Math.max(start, end); p += 1) pages.add(p);
        } else if (/^\d+$/.test(trimmed)) {
            pages.add(Number(trimmed));
        }
    }
    return pages.size ? [...pages].sort((a, b) => a - b) : undefined;
}

function parseBboxSpec(spec) {
    if (!spec) return undefined;
    const parts = String(spec).split(',').map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n))) {
        throw new Error('--bbox requires four numbers: x,y,width,height');
    }
    return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
}

async function withManagerForFile(pdfPath, callback) {
    const resolved = path.resolve(pdfPath);
    const config = loadConfig({
        allowRoots: [path.dirname(resolved)],
        cacheMode: 'ephemeral',
    });
    const manager = await new DocumentManager(config).init();
    try {
        return await callback(manager, resolved);
    } finally {
        await manager.close();
    }
}

function buildSetupSnippet(client, allowRoot) {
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
    const { positional, flags } = parseFlagArgs(rest);

    if (subcommand === 'setup') {
        const client = String(flags.client || 'claude-desktop').toLowerCase();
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
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        const results = list.map(att => secret
            ? verifyAttestation(att, secret, { requireSupported: true })
            : { valid: att?.verdict === 'supported', reason: att?.verdict === 'supported' ? null : `verdict_${att?.verdict || 'missing'}`, verdict: att?.verdict || null });
        const allValid = results.every(r => r.valid);
        process.stdout.write(`${JSON.stringify({ ok: allValid, results }, null, 2)}\n`);
        return allValid ? 0 : 2;
    }

    const pdfArg = positional[0];
    if (!pdfArg) {
        throw new Error(`Missing <pdf> argument for "${subcommand}". Run \`pdf-decompiler --help\` for usage.`);
    }

    if (subcommand === 'inspect') {
        const info = await withManagerForFile(pdfArg, (manager, source) => manager.documentInfo({ source }));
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
        const res = await withManagerForFile(pdfArg, (manager, source) => manager.search({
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
        const res = await withManagerForFile(pdfArg, (manager, source) => manager.getPages({
            source,
            pages,
            mode: 'text',
            outputFormat,
            ...(flags.compact && outputFormat === 'structured' ? { detail: 'compact' } : {}),
            ...(flags.compact && outputFormat === 'markdown' ? { citationDetail: 'compact' } : {}),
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
        if (!elementId) throw new Error('Usage: pdf-decompiler table <pdf> <elementId> [--compact] [--json]');
        const res = await withManagerForFile(pdfArg, (manager, source) => manager.getElement({
            source,
            elementId,
            tableDetail: flags.compact ? 'compact' : 'full',
        }));
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return 0;
    }

    if (subcommand === 'crop') {
        const page = Number(positional[1] || flags.page || 1);
        const bbox = parseBboxSpec(flags.bbox);
        const format = flags.format === 'jpeg' ? 'jpeg' : 'png';
        const asset = await withManagerForFile(pdfArg, (manager, source) => manager.renderPage({
            source,
            page,
            ...(bbox ? { bbox } : {}),
            format,
            maxDimension: Number(flags['max-dim']) || 1200,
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
            throw new Error('Usage: pdf-decompiler verify <pdf> --claim "..." --elements id1,id2 [--provider auto|deterministic|jev]');
        }
        const res = await withManagerForFile(pdfArg, (manager, source) => manager.verifyClaim({
            source,
            claim,
            elementIds,
            provider: flags.provider || 'auto',
            ...(flags.threshold ? { threshold: Number(flags.threshold) } : {}),
        }));
        process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
        return res.verdict === 'supported' ? 0 : 2;
    }

    throw new Error(`Unknown CLI subcommand: ${subcommand}`);
}
