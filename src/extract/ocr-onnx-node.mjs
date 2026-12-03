import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '../pdf/canvas.mjs';
import { resolveOnnxOcrModels } from './ocr-models.mjs';
import { buildRapidOcrResult } from './ocr-rapidocr.mjs';

const WORKER_PATH = fileURLToPath(new URL('./ppocr-worker.mjs', import.meta.url));
const require = createRequire(import.meta.url);
const STARTUP_TIMEOUT_MS = 15_000;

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

export function createOnnxOcrSession({ modelDir = null, threads = 2, timeoutMs = 30_000 } = {}) {
    const boundedThreads = Math.max(1, Math.min(4, Number.isFinite(threads) ? Math.floor(threads) : 2));
    let child = null;
    let rl = null;
    let nextId = 1;
    const pending = new Map();
    let closed = false;
    let startPromise = null;
    let queue = Promise.resolve();

    const failAll = error => {
        for (const { reject, timer } of pending.values()) {
            clearTimeout(timer);
            reject(error);
        }
        pending.clear();
    };

    const killWorker = () => {
        if (rl) {
            try { rl.close(); } catch {}
            rl = null;
        }
        if (child) {
            try { child.kill('SIGKILL'); } catch {}
            child = null;
        }
        startPromise = null;
    };

    async function ensureStarted() {
        if (closed) throw new Error('ONNX PP-OCR session is closed');
        if (child && !child.killed && startPromise) return startPromise;
        startPromise = (async () => {
            if (!hasOnnxRuntimeNode()) {
                throw new Error('onnxruntime-node is not installed. Run `npm install onnxruntime-node`.');
            }
            const models = await resolveOnnxOcrModels(modelDir);
            if (!models.available) {
                throw new Error(`PP-OCR ONNX models not found in ${models.dir}. Run \`pdf-decompiler ocr install\`.`);
            }
            const proc = spawn(process.execPath, [
                WORKER_PATH,
                '--det', models.detPath,
                '--rec', models.recPath,
                '--threads', String(boundedThreads),
            ], {
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
            });
            child = proc;
            proc.stderr?.resume();
            proc.stdin?.on('error', () => {});
            rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });

            let readyResolve;
            let readyReject;
            const readyPromise = new Promise((resolve, reject) => {
                readyResolve = resolve;
                readyReject = reject;
            });
            const startTimer = setTimeout(() => {
                const err = new Error('ONNX PP-OCR worker timed out during startup');
                readyReject?.(err);
                killWorker();
            }, STARTUP_TIMEOUT_MS);

            rl.on('line', line => {
                let msg;
                try {
                    msg = JSON.parse(line);
                } catch {
                    return;
                }
                if (msg.ready) {
                    clearTimeout(startTimer);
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

            proc.once('exit', code => {
                clearTimeout(startTimer);
                const err = new Error(`ONNX PP-OCR worker exited with code ${code}`);
                readyReject?.(err);
                if (child === proc) {
                    child = null;
                    startPromise = null;
                }
                failAll(err);
            });
            proc.once('error', error => {
                clearTimeout(startTimer);
                readyReject?.(error);
                if (child === proc) {
                    child = null;
                    startPromise = null;
                }
                failAll(error);
            });

            await readyPromise;
        })().catch(err => {
            startPromise = null;
            throw err;
        });
        return startPromise;
    }

    async function runRecognizeRgba(width, height, rgbaBuffer, effectiveTimeoutMs = timeoutMs) {
        await ensureStarted();
        if (!child || child.killed) throw new Error('ONNX PP-OCR worker is not running');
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
                killWorker();
                reject(new Error('ONNX PP-OCR request timed out'));
            }, Math.max(500, effectiveTimeoutMs));
            pending.set(id, { resolve, reject, timer });
            try {
                child.stdin.write(`${JSON.stringify(payload)}\n`);
            } catch (err) {
                clearTimeout(timer);
                pending.delete(id);
                reject(err);
            }
        });
        const text = lines.map(l => l.text).join('\n').trim();
        const meanConfidence = lines.length
            ? lines.reduce((sum, l) => sum + l.confidence, 0) / lines.length
            : 0;
        return { text, confidence: meanConfidence, lines, engine: 'onnx' };
    }

    const session = {
        recognizeRgba(width, height, rgbaBuffer, effectiveTimeoutMs = timeoutMs) {
            const task = queue.then(() => runRecognizeRgba(width, height, rgbaBuffer, effectiveTimeoutMs));
            queue = task.catch(() => {});
            return task;
        },
        async recognizeCanvas(canvas, effectiveTimeoutMs = timeoutMs) {
            const ctx = canvas.getContext('2d');
            const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            return session.recognizeRgba(canvas.width, canvas.height, imageData.data, effectiveTimeoutMs);
        },
        async recognize(pngBuffer, pageNum = 1, geometry = {}, deadline = null) {
            const remaining = deadline ? deadline - Date.now() : timeoutMs;
            if (remaining <= 500) {
                return { ok: false, reason: 'ONNX PP-OCR timed out', blocks: [], text: '', lines: [], diagnostics: [], warnings: [], engine: 'onnx' };
            }
            try {
                const { loadImage } = await import('@napi-rs/canvas');
                const img = await loadImage(pngBuffer);
                const canvas = createCanvas(img.width, img.height);
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                const raw = await session.recognizeCanvas(canvas, Math.min(timeoutMs, remaining));
                const targetW = geometry?.pageWidth ?? geometry?.width ?? img.width;
                const targetH = geometry?.pageHeight ?? geometry?.height ?? img.height;
                const sx = targetW / Math.max(1, img.width);
                const sy = targetH / Math.max(1, img.height);
                const ox = geometry?.x ?? 0;
                const oy = geometry?.y ?? 0;
                const scaledLines = raw.lines.map(line => ({
                    text: line.text,
                    confidence: line.confidence,
                    bbox: [
                        ox + line.bbox.x * sx,
                        oy + line.bbox.y * sy,
                        ox + (line.bbox.x + line.bbox.width) * sx,
                        oy + (line.bbox.y + line.bbox.height) * sy,
                    ],
                }));
                const built = buildRapidOcrResult(scaledLines, pageNum, {
                    ...geometry,
                    pageWidth: targetW,
                    pageHeight: targetH,
                    fullPageWidth: geometry?.fullPageWidth ?? targetW,
                    fullPageHeight: geometry?.fullPageHeight ?? targetH,
                });
                return {
                    ...built,
                    confidence: raw.confidence,
                    engine: 'onnx',
                };
            } catch (error) {
                return {
                    ok: false,
                    reason: error?.message || 'ONNX PP-OCR execution failed',
                    blocks: [],
                    text: '',
                    lines: [],
                    diagnostics: [],
                    warnings: [],
                    engine: 'onnx',
                };
            }
        },
        async close() {
            closed = true;
            if (child?.stdin && !child.stdin.destroyed) {
                try { child.stdin.end(); } catch {}
            }
            failAll(new Error('ONNX PP-OCR session closed'));
            killWorker();
        },
    };
    return session;
}
