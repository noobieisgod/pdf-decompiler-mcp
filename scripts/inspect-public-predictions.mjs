import fs from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../src/config/runtime.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { PdfDecompilerError } from '../src/core/errors.mjs';

const [input, manifest] = process.argv.slice(2);
if (!input || !manifest) throw new Error('Usage: node scripts/inspect-public-predictions.mjs <pdf-dir> <sample.json>');
const root = await fs.realpath(input);
const rows = JSON.parse(await fs.readFile(manifest, 'utf8'));
if (!Array.isArray(rows) || !rows.length || rows.length > 32) throw new Error('Use a sample of 1 to 32 benchmark pages');
const manager = await new DocumentManager(loadConfig({ cacheMode: 'none', allowRoots: [root], ocrPolicy: 'auto' })).init();
try {
    for (const { pdf, page, cohort, baselineBytes } of rows) {
        if (typeof pdf !== 'string' || !Number.isSafeInteger(page) || page < 1) throw new Error('Invalid sample');
        let opened;
        try {
            opened = await manager.open({ source: path.resolve(root, pdf), pages: [{ start: page, end: page }] });
        } catch (error) {
            if (!(error instanceof PdfDecompilerError)) throw error;
            console.log(JSON.stringify({ pdf, page, cohort, baselineBytes, errorCode: error.code }));
            continue;
        }
        try {
            const { model } = await manager.requireState(opened.documentId, opened.extractionFingerprint);
            const record = model.pages.find(item => item.number === page);
            if (!record) throw new Error(`Incomplete extraction for ${pdf} p${page}`);
            const elements = model.elements.filter(element => element.page === page);
            const blocks = elements.filter(element => element.type === 'block');
            const tables = elements.filter(element => element.type === 'table');
            console.log(JSON.stringify({ pdf, page, cohort, baselineBytes, width: record.width, height: record.height,
                routingMode: record.routingMode, visualType: record.visualType, visualSignals: record.visualSignals, ocr: record.ocr,
                textChars: blocks.reduce((sum, element) => sum + [...element.text].length, 0),
                nativeBlocks: blocks.filter(element => element.textSource === 'native').length,
                ocrBlocks: blocks.filter(element => element.textSource === 'ocr').length,
                tableCells: tables.reduce((sum, element) => sum + element.cells.length, 0),
                visualElements: elements.filter(element => element.type === 'figure').length }));
        } finally {
            await manager.closeDocument(opened);
        }
    }
} finally {
    await manager.close();
}
