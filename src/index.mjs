#!/usr/bin/env node
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { PDFiumLibrary } from '@hyzyla/pdfium';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { pathToFileURL } from 'node:url';
import pkg from '../package.json' with { type: 'json' };
import { loadConfig } from './config/runtime.mjs';
import { detectTesseract, missingTesseractLanguages } from './extract/ocr.mjs';
import { resolveOnnxOcrModels } from './extract/ocr-models.mjs';
import { detectOnnxOcr, hasOnnxRuntimeNode } from './extract/ocr-onnx-node.mjs';
import { detectRapidOcr } from './extract/ocr-rapidocr.mjs';
import { DocumentManager } from './runtime/document-manager.mjs';
import { createServer } from './server/create-server.mjs';
import { TimedTransport } from './runtime/timing.mjs';
import { CLI_SUBCOMMANDS, runCliCommand } from './cli/index.mjs';

export function parseArgs(args) {
    const overrides = {};
    const listOptions = new Map([['--allow-root', 'allowRoots'], ['--deny-root', 'denyRoots']]);
    for (let index = 0; index < args.length; index += 1) {
        const option = args[index];
        if (option === '--mcp' || option === 'mcp') {
            continue;
        } else if (listOptions.has(option)) {
            const key = listOptions.get(option);
            overrides[key] ||= [];
            while (args[index + 1] && !args[index + 1].startsWith('--')) overrides[key].push(args[++index]);
            if (!overrides[key].length) throw new Error(`${option} requires at least one directory`);
        } else if (option === '--cache-mode') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--cache-mode requires persistent, ephemeral, or none');
            overrides.cacheMode = args[++index];
        } else if (option === '--cache-directory') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--cache-directory requires a directory path');
            overrides.cacheDirectory = args[++index];
        } else if (option === '--ocr-languages') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--ocr-languages requires Tesseract language codes');
            overrides.ocrLanguages = args[++index];
        } else if (option === '--ocr-engine') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--ocr-engine requires tesseract|rapidocr|onnx');
            overrides.ocrEngine = args[++index];
        } else if (option === '--rapidocr-python') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--rapidocr-python requires a Python executable path');
            overrides.rapidocrPython = args[++index];
        } else if (option === '--ocr-threads') {
            if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error('--ocr-threads requires an integer between 1 and 4');
            overrides.ocrThreads = Number(args[++index]);
        } else if (option === '--unrestricted-local-access') {
            overrides.unrestrictedLocalAccess = true;
        } else if (option === '--allow-unc') {
            overrides.allowUnc = true;
        } else if (option === '--allow-remote-verify') {
            overrides.verifyAllowRemote = true;
        } else if (option === '--debug') {
            overrides.debug = true;
        } else {
            throw new Error(`Unknown command-line option: ${option}`);
        }
    }
    return overrides;
}

export async function main(overrides = parseArgs(process.argv.slice(2))) {
    const config = loadConfig(overrides);
    const manager = await new DocumentManager(config).init();
    const handle = serveStdio(() => createServer(manager), {
        legacy: 'serve',
        transport: new TimedTransport(new StdioServerTransport()),
        onerror: error => console.error(`[pdf-decompiler-mcp] ${config.debug ? error.stack : error.message}`),
    });
    let closing = false;
    const close = async () => {
        if (closing) return;
        closing = true;
        await handle.close().catch(() => {});
        await manager.close();
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
    process.once('beforeExit', close);
    return { handle, manager, close };
}

export async function runDoctor(overrides = {}) {
    const config = loadConfig(overrides);
    const checks = [];
    const major = Number(process.versions.node.split('.')[0]);
    checks.push({ name: 'node', status: [22, 24].includes(major) ? 'pass' : 'fail', detail: `Node.js ${process.versions.node}; supported majors are 22 and 24` });
    for (const [kind, roots] of [['allow root', config.allowRoots], ['deny root', config.denyRoots]]) {
        for (const root of roots) {
            try {
                const stat = await fs.stat(await fs.realpath(root));
                checks.push({ name: kind, status: stat.isDirectory() ? 'pass' : 'fail', detail: `${root} ${stat.isDirectory() ? 'is accessible' : 'is not a directory'}` });
            } catch {
                checks.push({ name: kind, status: 'fail', detail: `${root} is not an accessible directory` });
            }
        }
    }
    if (!config.allowRoots.length && !config.unrestrictedLocalAccess) {
        checks.push({ name: 'local access', status: 'warn', detail: 'No allow root is configured, so local PDF access is denied' });
    } else {
        checks.push({ name: 'local access', status: 'pass', detail: config.unrestrictedLocalAccess ? 'Unrestricted local access is enabled explicitly' : `${config.allowRoots.length} allow root(s) configured` });
    }
    let manager;
    try {
        manager = await new DocumentManager(config).init();
        checks.push({ name: 'startup', status: 'pass', detail: `Server state and ${config.cache.mode} cache initialized` });
    } catch {
        checks.push({ name: 'startup', status: 'fail', detail: 'Server state or cache initialization failed' });
    } finally {
        await manager?.close().catch(() => {});
    }

    try {
        await PDFiumLibrary.init();
        checks.push({ name: 'pdfium', status: 'pass', detail: 'PDFium WASM runtime initialized' });
    } catch {
        checks.push({ name: 'pdfium', status: 'warn', detail: 'PDFium WASM runtime unavailable' });
    }

    const typesafeKeySet = Boolean(process.env.TYPESAFE_API_KEY);
    checks.push({
        name: 'typesafe_api_key',
        status: 'pass',
        detail: `TYPESAFE_API_KEY set=${typesafeKeySet}`,
    });

    const attestationKeySet = Boolean(process.env.PDF_DECOMPILER_ATTESTATION_KEY);
    checks.push({
        name: 'attestation_key',
        status: 'pass',
        detail: `PDF_DECOMPILER_ATTESTATION_KEY set=${attestationKeySet}`,
    });

    const tesseractAvailable = detectTesseract();
    const missingTesseract = tesseractAvailable ? missingTesseractLanguages(config.ocrLanguages) : [];
    checks.push({
        name: 'tesseract',
        status: tesseractAvailable && !missingTesseract.length ? 'pass' : 'warn',
        detail: !tesseractAvailable
            ? 'Tesseract CLI unavailable'
            : (missingTesseract.length
                ? `Tesseract available; missing language data: ${missingTesseract.join(', ')}`
                : `Tesseract available (${config.ocrLanguages})`),
    });

    const onnxRuntimeAvailable = hasOnnxRuntimeNode();
    const onnxModels = await resolveOnnxOcrModels();
    checks.push({
        name: 'onnx',
        status: onnxRuntimeAvailable && onnxModels.available ? 'pass' : 'warn',
        detail: `ONNX runtime=${onnxRuntimeAvailable ? 'available' : 'missing'}, models=${onnxModels.available ? 'installed' : 'missing'}`,
    });

    if (config.ocrPolicy === 'off') {
        checks.push({ name: 'ocr', status: 'pass', detail: 'OCR is disabled' });
    } else if (config.ocrEngine === 'onnx') {
        const available = await detectOnnxOcr();
        checks.push({
            name: 'ocr',
            status: available ? 'pass' : 'warn',
            detail: available
                ? `Pure-Node ONNX PP-OCR runtime available (threads=${config.ocrThreads})`
                : 'Pure-Node ONNX PP-OCR models not installed; run `pdf-decompiler ocr install` or switch to tesseract',
        });
    } else if (config.ocrEngine === 'rapidocr') {
        const available = detectRapidOcr(config.rapidocrPython);
        checks.push({
            name: 'ocr',
            status: available ? 'pass' : 'warn',
            detail: available
                ? `RapidOCR offline ONNX runtime available (threads=${config.ocrThreads})`
                : 'RapidOCR offline ONNX runtime unavailable; configure PDF_DECOMPILER_RAPIDOCR_PYTHON or switch to tesseract',
        });
    } else {
        const missing = missingTesseractLanguages(config.ocrLanguages);
        checks.push({
            name: 'ocr',
            status: missing.length ? 'warn' : 'pass',
            detail: missing.length
                ? `Tesseract language data unavailable: ${missing.join(', ')}`
                : `Tesseract data available for ${config.ocrLanguages}`,
        });
    }
    return { name: pkg.name, version: pkg.version, ready: !checks.some(check => check.status === 'fail'), checks };
}

function printDoctor(report) {
    console.log(`PDF Decompiler MCP ${report.version} doctor`);
    for (const check of report.checks) console.log(`[${check.status.toUpperCase()}] ${check.name}: ${check.detail}`);
    console.log(report.ready ? 'READY' : 'NOT READY');
}

function isDirectExecution() {
    if (!process.argv[1]) return false;
    try {
        return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
    } catch {
        return import.meta.url === pathToFileURL(process.argv[1]).href;
    }
}

if (isDirectExecution()) {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === '--version' || args[0] === '-v')) {
        console.log(pkg.version);
    } else if (args.includes('--help') || args.includes('-h')) {
        console.log([
            `pdf-decompiler v${pkg.version} — Apache-2.0 local-first PDF evidence, retrieval & claim-verification engine`,
            '',
            'Usage:',
            '  pdf-decompiler [mcp|--mcp] [--allow-root <dir>...] [--cache-mode persistent|ephemeral|none] [--ocr-engine tesseract|rapidocr|onnx] [--allow-remote-verify]',
            '  pdf-decompiler setup [--client claude-code|claude-desktop|cursor|codex|vscode] [--allow-root <dir>]',
            '  pdf-decompiler inspect <pdf> [--allow-remote] [--cache-mode persistent|ephemeral|none] [--json]',
            '  pdf-decompiler search <pdf> <query> [--page] [--phrase] [--allow-remote] [--json]',
            '  pdf-decompiler read <pdf> [--pages 1,2-4] [--markdown] [--compact|--full] [--allow-remote] [--json]',
            '  pdf-decompiler table <pdf> <elementId> [--compact|--full] [--allow-remote] [--json]',
            '  pdf-decompiler crop <pdf> <page> [--bbox x,y,w,h] [--out file.png] [--format png|jpeg] [--allow-remote]',
            '  pdf-decompiler verify <pdf> --claim "..." --elements id1,id2 [--verify-provider auto|deterministic|jev|gemini-decisions|openai-compat] [--allow-remote-verify] [--threshold 0.75]',
            '  pdf-decompiler gate [--input file.json] [--claim "..."] [--max-age-ms <ms>] [--allow-unsigned]',
            '  pdf-decompiler ocr install [--dir <path>]',
            '  pdf-decompiler doctor [--allow-root <dir>...]',
        ].join('\n'));
    } else if (args[0] === 'doctor') {
        runDoctor(parseArgs(args.slice(1))).then(report => {
            printDoctor(report);
            if (!report.ready) process.exitCode = 1;
        }).catch(error => {
            console.error(`[pdf-decompiler] ${error.message}`);
            process.exitCode = 1;
        });
    } else if (args[0] === 'mcp' || args[0] === '--mcp') {
        main(parseArgs(args.slice(1))).catch(error => {
            console.error(`[pdf-decompiler] ${error.message}`);
            process.exitCode = 1;
        });
    } else if (CLI_SUBCOMMANDS.has(args[0])) {
        runCliCommand(args[0], args.slice(1)).then(exitCode => {
            if (exitCode) process.exitCode = exitCode;
        }).catch(error => {
            console.error(`[pdf-decompiler] ${error.message}`);
            process.exitCode = 1;
        });
    } else {
        main(parseArgs(args)).catch(error => {
            console.error(`[pdf-decompiler] ${error.message}`);
            process.exitCode = 1;
        });
    }
}
