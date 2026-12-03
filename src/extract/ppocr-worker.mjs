import fs from 'node:fs';
import readline from 'node:readline';

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

function extractOnnxDictionary(modelPath) {
    const buf = fs.readFileSync(modelPath);
    const key = Buffer.from('character');
    let idx = buf.indexOf(key);
    while (idx !== -1) {
        const next = idx + key.length;
        if (buf[next] === 0x12) {
            let p = next + 1;
            let len = 0;
            let shift = 0;
            while (p < buf.length) {
                const b = buf[p++];
                len |= (b & 0x7f) << shift;
                if (!(b & 0x80)) break;
                shift += 7;
            }
            if (len > 100 && p + len <= buf.length) {
                const chars = buf.subarray(p, p + len).toString('utf8').split(/\r?\n/);
                return ['', ...chars, ' '];
            }
        }
        idx = buf.indexOf(key, idx + 1);
    }
    throw new Error(`Could not locate embedded character dictionary in ${modelPath}`);
}

function resizeRgbaBilinear(src, srcW, srcH, dstW, dstH) {
    const out = new Uint8Array(dstW * dstH * 3);
    const xRatio = srcW / dstW;
    const yRatio = srcH / dstH;
    for (let y = 0; y < dstH; y += 1) {
        const sy = (y + 0.5) * yRatio - 0.5;
        const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
        const y1 = Math.min(srcH - 1, y0 + 1);
        const wy = Math.max(0, sy - y0);
        for (let x = 0; x < dstW; x += 1) {
            const sx = (x + 0.5) * xRatio - 0.5;
            const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
            const x1 = Math.min(srcW - 1, x0 + 1);
            const wx = Math.max(0, sx - x0);
            const i00 = (y0 * srcW + x0) * 4;
            const i10 = (y0 * srcW + x1) * 4;
            const i01 = (y1 * srcW + x0) * 4;
            const i11 = (y1 * srcW + x1) * 4;
            const dstIdx = (y * dstW + x) * 3;
            for (let c = 0; c < 3; c += 1) {
                const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
                const bot = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
                out[dstIdx + c] = Math.round(top * (1 - wy) + bot * wy);
            }
        }
    }
    return out;
}

function findConnectedBoxes(probMap, w, h, thresh = 0.3, minScore = 0.5) {
    const visited = new Uint8Array(w * h);
    const boxes = [];
    const queue = new Int32Array(w * h);
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const start = y * w + x;
            if (visited[start] || probMap[start] < thresh) continue;
            visited[start] = 1;
            let head = 0;
            let tail = 0;
            queue[tail++] = start;
            let minX = x;
            let maxX = x;
            let minY = y;
            let maxY = y;
            let sumProb = 0;
            let count = 0;
            while (head < tail) {
                const cur = queue[head++];
                const cy = (cur / w) | 0;
                const cx = cur - cy * w;
                sumProb += probMap[cur];
                count += 1;
                if (cx < minX) minX = cx;
                if (cx > maxX) maxX = cx;
                if (cy < minY) minY = cy;
                if (cy > maxY) maxY = cy;
                const neighbors = [
                    cx > 0 ? cur - 1 : -1,
                    cx + 1 < w ? cur + 1 : -1,
                    cy > 0 ? cur - w : -1,
                    cy + 1 < h ? cur + w : -1,
                ];
                for (const n of neighbors) {
                    if (n >= 0 && !visited[n] && probMap[n] >= thresh) {
                        visited[n] = 1;
                        queue[tail++] = n;
                    }
                }
            }
            const bw = maxX - minX + 1;
            const bh = maxY - minY + 1;
            if (count < 8 || bw < 3 || bh < 3) continue;
            const score = sumProb / count;
            if (score < minScore) continue;
            // DBNet unclip expansion (bounded vertical pad to prevent bleeding into adjacent lines)
            const area = bw * bh;
            const perimeter = 2 * (bw + bh);
            const pad = Math.max(2, (area * 1.5) / Math.max(1, perimeter));
            const padY = Math.min(12, pad * 0.8);
            boxes.push({
                x0: Math.max(0, minX - pad),
                y0: Math.max(0, minY - padY),
                x1: Math.min(w, maxX + pad),
                y1: Math.min(h, maxY + padY),
                score,
            });
        }
    }
    return boxes;
}

function cropRgba(src, srcW, srcH, x0, y0, x1, y1) {
    const cx0 = Math.max(0, Math.min(srcW - 1, Math.floor(x0)));
    const cy0 = Math.max(0, Math.min(srcH - 1, Math.floor(y0)));
    const cx1 = Math.max(cx0 + 1, Math.min(srcW, Math.ceil(x1)));
    const cy1 = Math.max(cy0 + 1, Math.min(srcH, Math.ceil(y1)));
    const cw = cx1 - cx0;
    const ch = cy1 - cy0;
    const out = new Uint8Array(cw * ch * 4);
    for (let y = 0; y < ch; y += 1) {
        const srcOff = ((cy0 + y) * srcW + cx0) * 4;
        out.set(src.subarray(srcOff, srcOff + cw * 4), y * cw * 4);
    }
    return { data: out, width: cw, height: ch };
}

function ctcDecode(logits, timeSteps, numClasses, dict) {
    let prev = -1;
    const chars = [];
    let scoreSum = 0;
    let scoreCount = 0;
    for (let t = 0; t < timeSteps; t += 1) {
        const base = t * numClasses;
        let bestIdx = 0;
        let bestVal = logits[base];
        for (let c = 1; c < numClasses; c += 1) {
            const v = logits[base + c];
            if (v > bestVal) {
                bestVal = v;
                bestIdx = c;
            }
        }
        if (bestIdx !== 0 && bestIdx !== prev) {
            const ch = dict[bestIdx] ?? '';
            if (ch) {
                chars.push(ch);
                scoreSum += Math.max(0, Math.min(1, bestVal));
                scoreCount += 1;
            }
        }
        prev = bestIdx;
    }
    return {
        text: chars.join('').trim(),
        confidence: scoreCount > 0 ? scoreSum / scoreCount : 0,
    };
}

async function main() {
    const args = process.argv.slice(2);
    const detPath = args[args.indexOf('--det') + 1];
    const recPath = args[args.indexOf('--rec') + 1];
    const threadsArg = args.indexOf('--threads');
    const threads = threadsArg >= 0 ? Math.max(1, Number(args[threadsArg + 1]) || 1) : 2;

    const ort = await import('onnxruntime-node');
    const sessionOpts = {
        executionProviders: ['cpu'],
        intraOpNumThreads: threads,
        interOpNumThreads: 1,
    };
    const [detSession, recSession] = await Promise.all([
        ort.InferenceSession.create(detPath, sessionOpts),
        ort.InferenceSession.create(recPath, sessionOpts),
    ]);
    const dict = extractOnnxDictionary(recPath);
    const detInputName = detSession.inputNames[0];
    const detOutputName = detSession.outputNames[0];
    const recInputName = recSession.inputNames[0];
    const recOutputName = recSession.outputNames[0];

    const recognize = async ({ width, height, rgba }) => {
        const maxSide = 960;
        const ratio = Math.min(1, maxSide / Math.max(width, height, 1));
        const detW = Math.max(32, Math.round((width * ratio) / 32) * 32);
        const detH = Math.max(32, Math.round((height * ratio) / 32) * 32);
        const resized = resizeRgbaBilinear(rgba, width, height, detW, detH);
        const detTensorData = new Float32Array(3 * detH * detW);
        const planeSize = detH * detW;
        for (let i = 0; i < planeSize; i += 1) {
            // PP-OCR expects BGR channel order
            const r = resized[i * 3] / 255;
            const g = resized[i * 3 + 1] / 255;
            const b = resized[i * 3 + 2] / 255;
            detTensorData[i] = (b - DET_MEAN[0]) / DET_STD[0];
            detTensorData[planeSize + i] = (g - DET_MEAN[1]) / DET_STD[1];
            detTensorData[2 * planeSize + i] = (r - DET_MEAN[2]) / DET_STD[2];
        }
        const detTensor = new ort.Tensor('float32', detTensorData, [1, 3, detH, detW]);
        const detOut = await detSession.run({ [detInputName]: detTensor });
        const probMap = detOut[detOutputName].data;
        const boxes = findConnectedBoxes(probMap, detW, detH);
        const scaleX = width / detW;
        const scaleY = height / detH;
        const mappedBoxes = boxes
            .map(b => ({
                x0: b.x0 * scaleX,
                y0: b.y0 * scaleY,
                x1: b.x1 * scaleX,
                y1: b.y1 * scaleY,
            }))
            .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
        // Group into visual rows using transitive y-clustering, then sort each row left-to-right
        const orderedBoxes = [];
        let currentRow = [];
        let rowAnchorY = -Infinity;
        for (const box of mappedBoxes) {
            if (!currentRow.length || Math.abs(box.y0 - rowAnchorY) <= 12) {
                if (!currentRow.length) rowAnchorY = box.y0;
                currentRow.push(box);
            } else {
                currentRow.sort((a, b) => a.x0 - b.x0);
                orderedBoxes.push(...currentRow);
                currentRow = [box];
                rowAnchorY = box.y0;
            }
        }
        if (currentRow.length) {
            currentRow.sort((a, b) => a.x0 - b.x0);
            orderedBoxes.push(...currentRow);
        }

        const lines = [];
        for (const box of orderedBoxes) {
            const crop = cropRgba(rgba, width, height, box.x0, box.y0, box.x1, box.y1);
            const recH = 48;
            const recW = Math.max(16, Math.min(2048, Math.round((crop.width / Math.max(1, crop.height)) * recH)));
            const recRgb = resizeRgbaBilinear(crop.data, crop.width, crop.height, recW, recH);
            const recPlane = recH * recW;
            const recData = new Float32Array(3 * recPlane);
            for (let i = 0; i < recPlane; i += 1) {
                recData[i] = (recRgb[i * 3 + 2] / 255 - 0.5) / 0.5;
                recData[recPlane + i] = (recRgb[i * 3 + 1] / 255 - 0.5) / 0.5;
                recData[2 * recPlane + i] = (recRgb[i * 3] / 255 - 0.5) / 0.5;
            }
            const recTensor = new ort.Tensor('float32', recData, [1, 3, recH, recW]);
            const recOut = await recSession.run({ [recInputName]: recTensor });
            const outTensor = recOut[recOutputName];
            const [, timeSteps, numClasses] = outTensor.dims;
            const decoded = ctcDecode(outTensor.data, timeSteps, numClasses, dict);
            if (!decoded.text) continue;
            lines.push({
                text: decoded.text,
                confidence: Number(decoded.confidence.toFixed(4)),
                bbox: {
                    x: Math.round(box.x0),
                    y: Math.round(box.y0),
                    width: Math.max(1, Math.round(box.x1 - box.x0)),
                    height: Math.max(1, Math.round(box.y1 - box.y0)),
                },
            });
        }
        return lines;
    };

    process.stdout.write(`${JSON.stringify({ ready: true })}\n`);
    const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
    let inFlight = Promise.resolve();
    rl.on('line', line => {
        if (!line.trim()) return;
        rl.pause();
        inFlight = inFlight.then(async () => {
            let req;
            try {
                req = JSON.parse(line);
                const width = Number(req.width);
                const height = Number(req.height);
                if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
                    throw new Error('Invalid image dimensions for ONNX PP-OCR');
                }
                const rgba = req.rgbaPath ? fs.readFileSync(req.rgbaPath) : Buffer.from(req.rgbaBase64 || '', 'base64');
                const expectedBytes = width * height * 4;
                if (rgba.length < expectedBytes) {
                    throw new Error(`RGBA buffer too short (${rgba.length} < ${expectedBytes})`);
                }
                const lines = await recognize({ width, height, rgba });
                process.stdout.write(`${JSON.stringify({ id: req.id, ok: true, lines })}\n`);
            } catch (error) {
                process.stdout.write(`${JSON.stringify({ id: req?.id ?? null, ok: false, error: error?.message || String(error) })}\n`);
            } finally {
                rl.resume();
            }
        });
    });
    rl.on('close', () => {
        void inFlight.finally(() => process.exit(0));
    });
}

main().catch(error => {
    process.stderr.write(`${error?.stack || error}\n`);
    process.exit(1);
});
