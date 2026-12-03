import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { classifyParserFailure, parserErrorPayload } from './parser-errors.mjs';
import { readPdfFromStdin } from './worker-input.mjs';

const [outputPath, optionsJson] = process.argv.slice(2);
let finalized = false;

async function finalize(payload, exitCode) {
    if (finalized) return;
    finalized = true;
    const temporary = `${outputPath}.${process.pid}.tmp`;
    const encoded = JSON.stringify(payload);
    await fs.writeFile(temporary, encoded, { mode: 0o600 });
    await fs.rename(temporary, outputPath);
    process.exitCode = exitCode;
}

async function fail(error) {
    const diagnosticId = randomUUID();
    if (process.env.PDF_DECOMPILER_DEBUG === '1') console.error(`[pdf-parser:${diagnosticId}]`, error?.stack || error);
    const payload = error?.code === 'ocr_unavailable'
        ? { code: 'ocr_unavailable', message: error.message, diagnosticId }
        : parserErrorPayload(classifyParserFailure(error), diagnosticId);
    await finalize({ ok: false, error: payload }, 1).catch(() => {
        process.exitCode = 1;
    });
}

process.once('uncaughtException', error => { void fail(error); });
process.once('unhandledRejection', error => { void fail(error); });

async function main() {
    const options = JSON.parse(optionsJson);
    const ocrEngine = options.ocrEngine || 'tesseract';
    if (options.ocrPolicy === 'required') {
        if (ocrEngine === 'rapidocr') {
            const { detectRapidOcr } = await import('../extract/ocr-rapidocr.mjs');
            if (!detectRapidOcr(options.rapidocrPython)) {
                const err = new Error('RapidOCR offline runtime is required by the OCR policy but is not available');
                err.code = 'ocr_unavailable';
                throw err;
            }
        } else if (ocrEngine === 'onnx') {
            const { detectOnnxOcr } = await import('../extract/ocr-onnx-node.mjs');
            if (!await detectOnnxOcr()) {
                const err = new Error('ONNX PP-OCR runtime or models are required by the OCR policy but are not available. Install onnxruntime-node and run `pdf-decompiler ocr install`.');
                err.code = 'ocr_unavailable';
                throw err;
            }
        } else {
            const { detectTesseract } = await import('../extract/ocr.mjs');
            if (!detectTesseract()) {
                const err = new Error('Tesseract is required by the OCR policy but is not available on PATH');
                err.code = 'ocr_unavailable';
                throw err;
            }
        }
    }
    const bytes = readPdfFromStdin(options.inputBytes);
    const { extractPageContent } = await import('../extract/document.mjs');
    const result = await extractPageContent(bytes, options.pages, options.maxImageDim, {
        maxPages: options.maxPages,
        maxOcrRetryDim: options.maxOcrRetryDim,
        timeBudgetMs: options.timeBudgetMs,
        ocrPolicy: options.ocrPolicy,
        ocrEngine,
        rapidocrPython: options.rapidocrPython,
        ocrThreads: options.ocrThreads,
        ocrLanguages: options.ocrLanguages,
        maxDecompressedBytes: options.maxDecompressedBytes,
    });
    await finalize({ ok: true, result }, 0);
}

await main().catch(fail);
