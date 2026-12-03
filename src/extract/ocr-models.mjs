import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const ONNX_OCR_PINNED_REVISION = 'b8ff564a23de421e7144385bfe120fe2bb869932';
const MODEL_DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_MODEL_BYTES = 50 * 1024 * 1024;

export const ONNX_OCR_MODELS = Object.freeze({
    det: {
        filename: 'ch_PP-OCRv5_det_mobile.onnx',
        license: 'Apache-2.0',
        sha256: '4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae',
        url: `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/${ONNX_OCR_PINNED_REVISION}/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx`,
        fallbackUrls: [],
        aliases: ['ch_PP-OCRv5_det_mobile.onnx', 'PP-OCRv6_det_small.onnx', 'ch_PP-OCRv5_mobile_det.onnx', 'ch_PP-OCRv4_det_infer.onnx'],
    },
    rec: {
        filename: 'ch_PP-OCRv5_rec_mobile.onnx',
        license: 'Apache-2.0',
        sha256: '5825fc7ebf84ae7a412be049820b4d86d77620f204a041697b0494669b1742c5',
        url: `https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/${ONNX_OCR_PINNED_REVISION}/onnx/PP-OCRv5/rec/ch_PP-OCRv5_rec_mobile.onnx`,
        fallbackUrls: [],
        aliases: ['ch_PP-OCRv5_rec_mobile.onnx', 'PP-OCRv6_rec_small.onnx', 'ch_PP-OCRv5_rec_mobile_infer.onnx', 'ch_PP-OCRv4_rec_infer.onnx'],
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

async function downloadFile(urls, destination, expectedSha256) {
    let lastError = null;
    for (const url of urls) {
        const temp = `${destination}.${process.pid}.${Date.now()}.tmp`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), MODEL_DOWNLOAD_TIMEOUT_MS);
        try {
            const response = await fetch(url, { redirect: 'follow', signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
            const contentLength = Number(response.headers.get('content-length') || 0);
            if (contentLength > MAX_MODEL_BYTES) {
                throw new Error(`Model file exceeds ${MAX_MODEL_BYTES} byte safety limit (${contentLength} bytes)`);
            }
            const buffer = Buffer.from(await response.arrayBuffer());
            if (buffer.length < 100_000) throw new Error(`Downloaded file too small (${buffer.length} bytes)`);
            if (buffer.length > MAX_MODEL_BYTES) throw new Error(`Downloaded file exceeds ${MAX_MODEL_BYTES} byte limit`);
            const actualSha256 = crypto.createHash('sha256').update(buffer).digest('hex');
            if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
                throw new Error(`SHA-256 verification failed for ${path.basename(destination)}: expected ${expectedSha256}, got ${actualSha256}`);
            }
            await fs.mkdir(path.dirname(destination), { recursive: true });
            await fs.writeFile(temp, buffer, { mode: 0o600 });
            await fs.rename(temp, destination);
            return { bytes: buffer.length, sha256: actualSha256, verified: Boolean(expectedSha256), url };
        } catch (error) {
            await fs.unlink(temp).catch(() => {});
            lastError = error;
        } finally {
            clearTimeout(timer);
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
        const dest = path.join(dir, ONNX_OCR_MODELS.det.filename);
        results.det = await downloadFile(
            [ONNX_OCR_MODELS.det.url, ...ONNX_OCR_MODELS.det.fallbackUrls],
            dest,
            ONNX_OCR_MODELS.det.sha256,
        );
    } else {
        results.det = { path: existing.detPath, cached: true };
    }
    if (!existing.recPath) {
        const dest = path.join(dir, ONNX_OCR_MODELS.rec.filename);
        results.rec = await downloadFile(
            [ONNX_OCR_MODELS.rec.url, ...ONNX_OCR_MODELS.rec.fallbackUrls],
            dest,
            ONNX_OCR_MODELS.rec.sha256,
        );
    } else {
        results.rec = { path: existing.recPath, cached: true };
    }
    return { dir, ...(await resolveOnnxOcrModels(dir)), results };
}
