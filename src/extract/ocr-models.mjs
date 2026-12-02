import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const ONNX_OCR_MODELS = Object.freeze({
    det: {
        filename: 'PP-OCRv6_det_small.onnx',
        license: 'Apache-2.0',
        url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv5/det/ch_PP-OCRv5_mobile_det.onnx',
        fallbackUrls: [
            'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv5/ch_PP-OCRv5_mobile_det.onnx',
        ],
        // Alternate accepted filenames when using local RapidOCR model directories
        aliases: ['PP-OCRv6_det_small.onnx', 'ch_PP-OCRv5_mobile_det.onnx', 'ch_PP-OCRv4_det_infer.onnx'],
    },
    rec: {
        filename: 'PP-OCRv6_rec_small.onnx',
        license: 'Apache-2.0',
        url: 'https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/master/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile_infer.onnx',
        fallbackUrls: [
            'https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv5/ch_PP-OCRv5_rec_mobile_infer.onnx',
        ],
        aliases: ['PP-OCRv6_rec_small.onnx', 'ch_PP-OCRv5_rec_mobile_infer.onnx', 'ch_PP-OCRv4_rec_infer.onnx'],
    },
});

export function defaultOnnxOcrDir() {
    if (process.env.PDF_DECOMPILER_ONNX_OCR_DIR) {
        return path.resolve(process.env.PDF_DECOMPILER_ONNX_OCR_DIR);
    }
    const base = process.platform === 'win32'
        ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
        : (process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'));
    return path.join(base, 'pdf-decompiler', 'models', 'ppocr-onnx');
}

async function firstExisting(dir, names) {
    for (const name of names) {
        const candidate = path.join(dir, name);
        try {
            const stat = await fs.stat(candidate);
            if (stat.isFile() && stat.size > 100_000) return candidate;
        } catch { /* continue */ }
    }
    return null;
}

export async function resolveOnnxOcrModels(customDir = null) {
    const dir = customDir ? path.resolve(customDir) : defaultOnnxOcrDir();
    const detPath = await firstExisting(dir, ONNX_OCR_MODELS.det.aliases);
    const recPath = await firstExisting(dir, ONNX_OCR_MODELS.rec.aliases);
    return {
        dir,
        detPath,
        recPath,
        available: Boolean(detPath && recPath),
    };
}

async function downloadFile(urls, destination) {
    let lastError = null;
    for (const url of urls) {
        try {
            const response = await fetch(url, { redirect: 'follow' });
            if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
            const buffer = Buffer.from(await response.arrayBuffer());
            if (buffer.length < 100_000) throw new Error(`Downloaded file too small (${buffer.length} bytes)`);
            await fs.mkdir(path.dirname(destination), { recursive: true });
            const temp = `${destination}.${process.pid}.tmp`;
            await fs.writeFile(temp, buffer);
            await fs.rename(temp, destination);
            return { bytes: buffer.length, sha256: crypto.createHash('sha256').update(buffer).digest('hex'), url };
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError || new Error('Failed to download ONNX OCR model.');
}

export async function installOnnxOcrModels(customDir = null) {
    const dir = customDir ? path.resolve(customDir) : defaultOnnxOcrDir();
    await fs.mkdir(dir, { recursive: true });
    const existing = await resolveOnnxOcrModels(dir);
    const results = {};
    if (!existing.detPath) {
        const dest = path.join(dir, 'ch_PP-OCRv5_mobile_det.onnx');
        results.det = await downloadFile([ONNX_OCR_MODELS.det.url, ...ONNX_OCR_MODELS.det.fallbackUrls], dest);
    } else {
        results.det = { path: existing.detPath, cached: true };
    }
    if (!existing.recPath) {
        const dest = path.join(dir, 'ch_PP-OCRv5_rec_mobile_infer.onnx');
        results.rec = await downloadFile([ONNX_OCR_MODELS.rec.url, ...ONNX_OCR_MODELS.rec.fallbackUrls], dest);
    } else {
        results.rec = { path: existing.recPath, cached: true };
    }
    return { dir, ...(await resolveOnnxOcrModels(dir)), results };
}
