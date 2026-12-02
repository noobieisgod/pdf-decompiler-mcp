import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '../pdf/canvas.mjs';
import { resolveOnnxOcrModels } from './ocr-models.mjs';

const WORKER_PATH = fileURLToPath(new URL('./ppocr-worker.mjs', import.meta.url));
const require = createRequire(import.meta.url);

export function hasOnnxRuntimeNode() {
    try {
        require.resolve('onnxruntime-node');
        return true;
    } catch {
        return false;
    }
}

export async function detectOnnxOcr(modelDir = null) {
    if (!hasOnnxRuntimeNode()) return false;
    const models = await resolveOnnxOcrModels(modelDir);
    return models.available;
}

export async function createOnnxOcrSession({ modelDir = null, threads = 2, timeoutMs = 30_000 } = {}) {
    if (!hasOnnxRuntimeNode()) {
        throw new Error('onnxruntime-node is not installed. Run `npm install onnxruntime-node`.');
    }
    const models = await resolveOnnxOcrModels(modelDir);
    if (!models.available) {
        throw new Error(`PP-OCR ONNX models not found in ${models.dir}. Run \`pdf-decompiler ocr install\`.`);
    }

    const child = spawn(process.execPath, [
        WORKER_PATH,
        '--det', models.detPath,
        '--rec', models.recPath,
        '--threads', String(threads),
    ], {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    let nextId = 1;
    const pending = new Map();
    let readyResolve;
    let readyReject;
    const readyPromise = new Promise((resolve, reject) => {
        readyResolve = resolve;
        readyReject = reject;
    });

    const failAll = error => {
        readyReject?.(error);
        for (const { reject, timer } of pending.values()) {
            clearTimeout(timer);
            reject(error);
        }
        pending.clear();
    };

    rl.on('line', line => {
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            return;
        }
        if (msg.ready) {
            readyResolve?.();
            return;
        }
        const entry = pending.get(msg.id);
        if (!entry) return;
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok) entry.resolve(msg.lines);
        else entry.reject(new Error(msg.error || 'ONNX PP-OCR worker failed'));
    });

    child.once('exit', code => failAll(new Error(`ONNX PP-OCR worker exited with code ${code}`)));
    child.once('error', failAll);

    await readyPromise;

    return {
        async recognizeRgba(width, height, rgbaBuffer) {
            const id = nextId++;
            const payload = {
                id,
                width,
                height,
                rgbaBase64: Buffer.from(rgbaBuffer.buffer, rgbaBuffer.byteOffset, rgbaBuffer.byteLength).toString('base64'),
            };
            const lines = await new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    pending.delete(id);
                    reject(new Error('ONNX PP-OCR request timed out'));
                }, timeoutMs);
                pending.set(id, { resolve, reject, timer });
                child.stdin.write(`${JSON.stringify(payload)}\n`);
            });
            const text = lines.map(l => l.text).join('\n').trim();
            const meanConfidence = lines.length
                ? lines.reduce((sum, l) => sum + l.confidence, 0) / lines.length
                : 0;
            return { text, confidence: meanConfidence, lines, engine: 'onnx' };
        },
        async recognizeCanvas(canvas) {
            const ctx = canvas.getContext('2d');
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            return this.recognizeRgba(canvas.width, canvas.height, imageData.data);
        },
        async recognize(pngBuffer, _pageNum, regionGeom = null) {
            const { loadImage } = await import('@napi-rs/canvas');
            const img = await loadImage(pngBuffer);
            const canvas = createCanvas(img.width, img.height);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            const raw = await this.recognizeCanvas(canvas);
            const sx = regionGeom ? regionGeom.width / Math.max(1, img.width) : 1;
            const sy = regionGeom ? regionGeom.height / Math.max(1, img.height) : 1;
            const ox = regionGeom ? (regionGeom.x ?? 0) : 0;
            const oy = regionGeom ? (regionGeom.y ?? 0) : 0;
            const words = [];
            const blocks = raw.lines.map(line => {
                const bbox = {
                    x: ox + line.bbox.x * sx,
                    y: oy + line.bbox.y * sy,
                    width: Math.max(1, line.bbox.width * sx),
                    height: Math.max(1, line.bbox.height * sy),
                };
                words.push({ text: line.text, confidence: line.confidence, bbox });
                return { text: line.text, role: 'text', confidence: line.confidence, bbox };
            });
            return {
                text: raw.text,
                confidence: raw.confidence,
                words,
                blocks,
                status: raw.text ? 'accepted' : 'rejected',
                engine: 'onnx',
            };
        },
        close() {
            rl.close();
            child.kill();
        },
    };
}
