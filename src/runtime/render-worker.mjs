import fs from 'node:fs/promises';
import readline from 'node:readline';
import { JPEG_OUTPUT_QUALITY } from '../config/constants.mjs';
import { scaleCanvas } from '../pdf/canvas.mjs';
import { openPdfiumDocument, renderPdfiumPageToCanvas } from '../backend/pdfium-runtime.mjs';
import { readPdfFromStdin } from './worker-input.mjs';

async function atomicWriteJson(outputPath, payload) {
    const temp = `${outputPath}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(payload), { mode: 0o600 });
    await fs.rename(temp, outputPath);
}

async function renderWithDocument(document, options) {
    const pageCount = document.getPageCount();
    if (!Number.isInteger(options.page) || options.page < 1 || options.page > pageCount) {
        throw new Error(`Requested page ${options.page} is out of bounds (1..${pageCount}).`);
    }
    const { width: baseWidth, height: baseHeight } = document.getPageSize(options.page);
    const maxDimension = Math.max(64, Math.min(options.maxDimension || 1200, 4096));
    let canvas;
    if (options.bbox) {
        const rawW = Number(options.bbox.width);
        const rawH = Number(options.bbox.height);
        if (!Number.isFinite(rawW) || !Number.isFinite(rawH) || rawW <= 0 || rawH <= 0) {
            throw new Error('Render crop bbox must have positive width and height.');
        }
        const x = Math.max(0, Math.min(baseWidth - 1, Number(options.bbox.x || 0)));
        const y = Math.max(0, Math.min(baseHeight - 1, Number(options.bbox.y ?? options.bbox.yTop ?? 0)));
        const width = Math.max(1, Math.min(baseWidth - x, rawW));
        const height = Math.max(1, Math.min(baseHeight - y, rawH));
        const clipDim = Math.max(width, height, 1);
        const targetScale = clipDim > maxDimension ? maxDimension / clipDim : 1;
        canvas = await renderPdfiumPageToCanvas(
            document,
            options.page,
            { width: baseWidth * targetScale, height: baseHeight * targetScale },
            { x, y, width, height },
        );
    } else {
        const pageDim = Math.max(baseWidth, baseHeight, 1);
        // Pre-scale oversized pages (e.g. CAD/poster PDFs) before allocating the WASM bitmap to avoid OOM.
        const preScaleThreshold = Math.max(maxDimension, 1600);
        const viewport = pageDim > preScaleThreshold
            ? { width: baseWidth * (maxDimension / pageDim), height: baseHeight * (maxDimension / pageDim) }
            : null;
        canvas = await renderPdfiumPageToCanvas(document, options.page, viewport);
    }
    canvas = scaleCanvas(canvas, maxDimension);
    const format = options.format === 'jpeg' ? 'jpeg' : 'png';
    const encoded = await canvas.encode(format, format === 'jpeg' ? { quality: JPEG_OUTPUT_QUALITY } : undefined);
    return {
        mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
        width: canvas.width,
        height: canvas.height,
        data: Buffer.from(encoded).toString('base64'),
    };
}

const args = process.argv.slice(2);

if (args[0] === '--pool') {
    let cachedKey = null;
    let cachedDoc = null;
    const closeCached = () => {
        if (cachedDoc) {
            cachedDoc.destroy?.();
            cachedDoc = null;
            cachedKey = null;
        }
    };
    let inFlight = Promise.resolve();
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', line => {
        if (!line.trim()) return;
        rl.pause();
        inFlight = inFlight.then(async () => {
            let req;
            try {
                req = JSON.parse(line);
                const stat = await fs.stat(req.pdfPath);
                const key = `${req.pdfPath}:${stat.size}:${stat.mtimeMs}`;
                if (cachedKey !== key || !cachedDoc) {
                    closeCached();
                    const bytes = await fs.readFile(req.pdfPath);
                    cachedDoc = await openPdfiumDocument(bytes);
                    cachedKey = key;
                }
                const result = await renderWithDocument(cachedDoc, req);
                await atomicWriteJson(req.outputPath, { ok: true, result });
                process.stdout.write(`${JSON.stringify({ id: req.id, ok: true })}\n`);
            } catch (error) {
                closeCached();
                if (req?.outputPath) {
                    await atomicWriteJson(req.outputPath, { ok: false, error: { message: error?.message || String(error) } }).catch(() => {});
                }
                process.stdout.write(`${JSON.stringify({ id: req?.id ?? null, ok: false, error: { message: error?.message || String(error) } })}\n`);
            } finally {
                rl.resume();
            }
        });
    });
    rl.on('close', () => {
        void inFlight.finally(() => {
            closeCached();
            process.exit(0);
        });
    });
    process.once('uncaughtException', () => { closeCached(); process.exit(1); });
    process.once('unhandledRejection', () => { closeCached(); process.exit(1); });
} else {
    const [outputPath, optionsJson] = args;
    let finalized = false;
    const fail = async error => {
        if (finalized) return;
        finalized = true;
        await atomicWriteJson(outputPath, { ok: false, error: { message: error?.message || String(error) } }).catch(() => {});
        process.exitCode = 1;
    };
    process.once('uncaughtException', error => { void fail(error); });
    process.once('unhandledRejection', error => { void fail(error); });
    try {
        const options = JSON.parse(optionsJson);
        const bytes = options.pdfPath ? await fs.readFile(options.pdfPath) : readPdfFromStdin(options.inputBytes);
        const document = await openPdfiumDocument(bytes);
        try {
            const result = await renderWithDocument(document, options);
            finalized = true;
            await atomicWriteJson(outputPath, { ok: true, result });
        } finally {
            document.destroy?.();
        }
    } catch (error) {
        await fail(error);
    }
}
