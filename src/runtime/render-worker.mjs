import fs from 'node:fs/promises';
import readline from 'node:readline';
import { JPEG_OUTPUT_QUALITY } from '../config/constants.mjs';
import { scaleCanvas } from '../pdf/canvas.mjs';
import { openMupdfDocument, renderMupdfPageToCanvas } from '../backend/mupdf-runtime.mjs';
import { readPdfFromStdin } from './worker-input.mjs';

async function atomicWriteJson(outputPath, payload) {
    const temp = `${outputPath}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(payload), { mode: 0o600 });
    await fs.rename(temp, outputPath);
}

async function renderWithDocument(document, options) {
    const page = document.loadPage(options.page - 1);
    let baseWidth = 612;
    let baseHeight = 792;
    try {
        const [x0, y0, x1, y1] = page.getBounds();
        baseWidth = Math.max(1, x1 - x0);
        baseHeight = Math.max(1, y1 - y0);
    } finally {
        page.destroy();
    }
    const maxDimension = Math.max(64, Math.min(options.maxDimension || 1200, 4096));
    let canvas;
    if (options.bbox) {
        const x = Math.max(0, Math.min(baseWidth - 1, Number(options.bbox.x || 0)));
        const y = Math.max(0, Math.min(baseHeight - 1, Number(options.bbox.y ?? options.bbox.yTop ?? 0)));
        const width = Math.max(1, Math.min(baseWidth - x, Number(options.bbox.width || baseWidth)));
        const height = Math.max(1, Math.min(baseHeight - y, Number(options.bbox.height || baseHeight)));
        const clipDim = Math.max(width, height, 1);
        const targetScale = clipDim > maxDimension ? maxDimension / clipDim : 1;
        canvas = renderMupdfPageToCanvas(
            document,
            options.page,
            { width: baseWidth * targetScale, height: baseHeight * targetScale },
            { x, y, width, height },
        );
    } else {
        canvas = renderMupdfPageToCanvas(document, options.page);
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
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', async line => {
        if (!line.trim()) return;
        rl.pause();
        let req;
        try {
            req = JSON.parse(line);
            const stat = await fs.stat(req.pdfPath);
            const key = `${req.pdfPath}:${stat.size}:${stat.mtimeMs}`;
            if (cachedKey !== key || !cachedDoc) {
                closeCached();
                const bytes = await fs.readFile(req.pdfPath);
                cachedDoc = openMupdfDocument(bytes);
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
    rl.on('close', () => {
        closeCached();
        process.exit(0);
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
        const document = openMupdfDocument(bytes);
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
