import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/config/runtime.mjs';
import { PdfDecompilerError } from '../src/core/errors.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';

const [format, input, output, ...flags] = process.argv.slice(2);
if (!['olmocr', 'omni'].includes(format) || !input || !output || flags.some(flag => !['--single-page', '--quality-only'].includes(flag))) {
    throw new Error('Usage: node scripts/benchmark-public-export.mjs <olmocr|omni> <pdf-dir> <prediction-dir> [--single-page] [--quality-only]');
}
const singlePage = format === 'omni' || flags.includes('--single-page');
const captureTiming = !flags.includes('--quality-only');

const sourceDirectory = await fs.realpath(input);
const outputDirectory = path.resolve(output);
const files = (await fs.readdir(sourceDirectory, { recursive: true })).filter(name => /\.pdf$/i.test(name)).sort();
if (!files.length) throw new Error('No PDFs found');
const config = loadConfig({ cacheMode: 'none', allowRoots: [sourceDirectory], ocrPolicy: 'auto' });
const manager = await new DocumentManager(config).init();

async function writePrediction(relative, page, markdown, started, errorCode) {
    const stem = relative.replace(/\.pdf$/i, '');
    const filename = path.join(outputDirectory, format === 'omni' ? `${stem}.md` : `${stem}_pg${page}_repeat1.md`);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await fs.writeFile(filename, markdown);
    console.log(JSON.stringify({ pdf: relative, page, bytes: Buffer.byteLength(markdown),
        elapsedMs: captureTiming ? performance.now() - started : undefined, errorCode }));
}

try {
    for (const relative of files) {
        const started = captureTiming ? performance.now() : null;
        let opened;
        try {
            opened = await manager.open({ source: path.join(sourceDirectory, relative), pages: [{ start: 1, end: 1 }] });
        } catch (error) {
            // With known single-page inputs, a parser failure still has a known prediction name.
            if (!singlePage || !(error instanceof PdfDecompilerError)
                || !['PDF_PARSER_CRASH', 'PDF_PARSER_TIMEOUT'].includes(error.code)) throw error;
            await writePrediction(relative, 1, '', started, error.code);
            continue;
        }
        try {
            if (singlePage && opened.totalPages !== 1) throw new Error(`Expected a single-page PDF: ${relative}`);
            for (let page = 1; page <= opened.totalPages; page++) {
                const pageOpen = page === 1 ? opened : await manager.open({
                    documentId: opened.documentId, extractionFingerprint: opened.extractionFingerprint,
                    sourceId: opened.sourceId, pages: [{ start: page, end: page }],
                });
                if (!pageOpen.completion.requestedScopeComplete) throw new Error(`Page extraction incomplete: ${relative} p${page}`);
                const pieces = [];
                let cursor;
                do {
                    const result = await manager.getPages({ ...opened, pages: [page], mode: 'text', outputFormat: 'markdown',
                        tableDetail: 'full', budget: { estimatedTokens: 32_000 }, cursor });
                    pieces.push(result.markdown);
                    cursor = result.nextCursor;
                } while (cursor);

                // Page anchors and element IDs are MCP transport metadata.
                const markdown = pieces.join('\n\n').replace(/^(?:<!-- pdf-decompiler [^\n]* -->|<a id="page-\d+"><\/a>)\n/gm, '').trim();
                await writePrediction(relative, page, markdown, started);
            }
        } finally {
            await manager.closeDocument(opened);
        }
    }
} finally {
    await manager.close();
}
