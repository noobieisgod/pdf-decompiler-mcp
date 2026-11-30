import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { normalizeBBox } from '../model/geometry.mjs';
import { OCR_TIMEOUT_MS, ocrTextLooksGood } from './ocr.mjs';
import { extractRasterRuleVectors } from './raster-rules.mjs';
import { normalizeTableRows } from './tables.mjs';
import { buildTextBlocks } from './text.mjs';
import { extractVectorTables } from './vector-table.mjs';

const WORKER_SCRIPT = fileURLToPath(new URL('./rapidocr-worker.py', import.meta.url));
const MIN_LINE_CONFIDENCE = 0.5;
const MIN_MEAN_CONFIDENCE = 0.55;
const MAX_LOW_CONFIDENCE_RATIO = 0.45;
const NUMERIC_CERTAINTY_THRESHOLD = 0.9;
const MAX_RAPIDOCR_LINES = 10_000;
const HAS_DIGIT = /\p{Nd}/u;
const probeCache = new Map();

export function clearRapidOcrProbeCache() {
    probeCache.clear();
}

export function resolveRapidOcrPython(configuredPath = null) {
    if (configuredPath && typeof configuredPath === 'string' && configuredPath.trim()) {
        return configuredPath.trim();
    }
    if (process.env.PDF_DECOMPILER_RAPIDOCR_PYTHON?.trim()) {
        return process.env.PDF_DECOMPILER_RAPIDOCR_PYTHON.trim();
    }
    return process.platform === 'win32' ? 'python' : 'python3';
}

export function detectRapidOcr(configuredPath = null) {
    const executable = resolveRapidOcrPython(configuredPath);
    if (probeCache.has(executable)) return probeCache.get(executable);
    let available = false;
    try {
        const probe = spawnSync(executable, [
            '-I',
            '-c',
            'import pathlib, rapidocr, onnxruntime; p = pathlib.Path(rapidocr.__file__).parent; assert next(p.rglob("PP-OCRv6_det_small.onnx"), None) and next(p.rglob("PP-OCRv6_rec_small.onnx"), None) and next(p.rglob("ch_ppocr_mobile_v2.0_cls_mobile.onnx"), None)',
        ], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 8000,
        });
        available = probe.status === 0;
    } catch {
        available = false;
    }
    probeCache.set(executable, available);
    return available;
}

export function buildRapidOcrResult(rawLines, pageNum, geometry = {}) {
    const pageWidth = geometry.pageWidth || 612;
    const pageHeight = geometry.pageHeight || 792;
    const offsetX = geometry.x || 0;
    const offsetY = geometry.y || 0;
    const maxX = offsetX + pageWidth;
    const maxY = offsetY + pageHeight;
    const fullPageWidth = Math.max(maxX, geometry.fullPageWidth || 0);
    const fullPageHeight = Math.max(maxY, geometry.fullPageHeight || 0);

    const boundedLines = Array.isArray(rawLines) ? rawLines.slice(0, MAX_RAPIDOCR_LINES) : [];
    const validLines = [];
    for (const line of boundedLines) {
        const text = String(line?.text ?? '').normalize('NFKC').trim();
        if (!text) continue;
        const confidence = Number(line?.confidence);
        if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) continue;
        const box = Array.isArray(line?.bbox) && line.bbox.length === 4 ? line.bbox : null;
        if (!box) continue;
        const x0 = Math.max(offsetX, Math.min(maxX, Number(box[0])));
        const y0 = Math.max(offsetY, Math.min(maxY, Number(box[1])));
        const x1 = Math.max(offsetX, Math.min(maxX, Number(box[2])));
        const y1 = Math.max(offsetY, Math.min(maxY, Number(box[3])));
        if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1) || x1 <= x0 || y1 <= y0) {
            continue;
        }
        const bbox = normalizeBBox({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, fullPageWidth, fullPageHeight);
        if (!bbox) continue;
        validLines.push({
            str: text,
            x: bbox.x,
            yTop: bbox.y,
            w: bbox.width,
            h: bbox.height,
            bbox,
            confidence,
        });
    }

    if (!validLines.length) {
        return { ok: false, reason: 'RapidOCR returned no usable text', blocks: [], text: '', lines: [], diagnostics: [], warnings: [] };
    }

    const meanConf = validLines.reduce((sum, item) => sum + item.confidence, 0) / validLines.length;
    const lowConfRatio = validLines.filter(item => item.confidence < MIN_LINE_CONFIDENCE).length / validLines.length;
    const diagnostics = validLines.length <= 2
        ? [{ code: 'ocr_low_sample_count', sampleCount: validLines.length }]
        : [];

    if (meanConf < MIN_MEAN_CONFIDENCE || lowConfRatio > MAX_LOW_CONFIDENCE_RATIO) {
        return {
            ok: false,
            reason: meanConf < MIN_MEAN_CONFIDENCE ? 'RapidOCR line confidence was too low' : 'RapidOCR output contained too many low-confidence lines',
            blocks: [],
            text: '',
            lines: validLines,
            diagnostics,
            warnings: [],
        };
    }

    const digitLines = validLines.filter(item => HAS_DIGIT.test(item.str));
    const uncertainDigitLines = digitLines.filter(item => item.confidence < NUMERIC_CERTAINTY_THRESHOLD);
    const confidentNumbers = digitLines.length > 0 && uncertainDigitLines.length === 0;

    const viewport = { width: fullPageWidth, height: fullPageHeight, rotation: 0 };
    const layout = buildTextBlocks(validLines, viewport);
    const ocrSource = geometry.ocrSource ?? { scope: 'page', page: pageNum };
    const blocks = layout.blocks.map(block => ({
        ...block,
        textSource: 'ocr',
        extractionMethod: 'ocr',
        ocrSource,
    }));
    const text = blocks.map(block => block.text).join('\n\n').trim();
    const quality = ocrTextLooksGood(text, confidentNumbers || digitLines.length > 0);
    if (!quality.ok) {
        // High-confidence neural OCR on formula-heavy, tabular, or short-token pages
        // (e.g. math proofs, exam solutions) can fail Tesseract's 3-letter prose ratio
        // despite clean recognition. Allow it only under strict confidence and alnum guards.
        const compact = text.replace(/\s+/g, '');
        const alnumCount = (compact.match(/[\p{L}\p{N}\p{M}]/gu) ?? []).length;
        const alnumRatio = compact.length ? alnumCount / compact.length : 0;
        const repeatedRuns = (text.match(/(.)\1{4,}/gu) ?? []).join('').length;
        const repeatedRatio = text.length ? repeatedRuns / text.length : 0;
        const highConfStructured = validLines.length >= 3
            && meanConf >= 0.82
            && lowConfRatio <= 0.15
            && compact.length >= 20
            && alnumCount >= 12
            && alnumRatio >= 0.35
            && repeatedRatio <= 0.30;
        if (!highConfStructured) {
            return { ok: false, reason: quality.reason, blocks: [], text: '', lines: validLines, diagnostics, warnings: [] };
        }
    }

    const warnings = uncertainDigitLines.length > 0
        ? [{ code: 'ocr_uncertain_numbers', message: `${uncertainDigitLines.length} recognized numeric line(s) had confidence below 90% and should be visually verified.` }]
        : [];

    return {
        ok: true,
        reason: null,
        text,
        blocks,
        lines: validLines,
        tables: [],
        diagnostics,
        warnings,
    };
}

function splitOcrLinesToWords(lines) {
    const words = [];
    for (const ln of lines) {
        const text = ln.str || '';
        const totalChars = Math.max(1, text.length);
        const regex = /\S+/g;
        let match;
        while ((match = regex.exec(text)) !== null) {
            const startRatio = match.index / totalChars;
            const endRatio = (match.index + match[0].length) / totalChars;
            words.push({
                text: match[0],
                box: [ln.x + ln.w * startRatio, ln.yTop, ln.x + ln.w * endRatio, ln.yTop + ln.h],
            });
        }
    }
    return words;
}

export function extractRapidOcrTables(canvas, geometry, ocrResult, pageNum) {
    if (!ocrResult?.ok || !Array.isArray(ocrResult.lines) || ocrResult.lines.length < 4 || !canvas) {
        return ocrResult;
    }
    const vectors = extractRasterRuleVectors(canvas, geometry);
    if (vectors.length < 2) return ocrResult;

    const fullPageWidth = Math.max((geometry.x || 0) + (geometry.pageWidth || 612), geometry.fullPageWidth || 0);
    const fullPageHeight = Math.max((geometry.y || 0) + (geometry.pageHeight || 792), geometry.fullPageHeight || 0);
    const viewport = { width: fullPageWidth, height: fullPageHeight, rotation: 0 };
    const readWords = () => splitOcrLinesToWords(ocrResult.lines);

    let vectorResult;
    try {
        vectorResult = extractVectorTables(vectors, ocrResult.lines, viewport, readWords);
    } catch {
        return ocrResult;
    }
    if (!vectorResult?.tables?.length) return ocrResult;

    const ocrSource = geometry.ocrSource ?? { scope: 'page', page: pageNum };
    const nonTableSet = new Set(vectorResult.nonTableItems);
    const consumedItems = ocrResult.lines.filter(item => !nonTableSet.has(item));
    const tables = vectorResult.tables.map(table => {
        const tb = table.bbox;
        const tableItems = tb
            ? consumedItems.filter(item => {
                const cx = item.x + item.w / 2;
                const cy = item.yTop + item.h / 2;
                return cx >= tb.x - 4 && cx <= tb.x + tb.width + 4 && cy >= tb.y - 4 && cy <= tb.y + tb.height + 4;
            })
            : consumedItems;
        const lowConfidence = tableItems.some(item => HAS_DIGIT.test(item.str) && item.confidence < NUMERIC_CERTAINTY_THRESHOLD);
        return {
            rows: normalizeTableRows(table.rows),
            cells: table.cells || null,
            bbox: table.bbox,
            headerRows: table.headerRows,
            lowConfidence,
        };
    });

    const layout = buildTextBlocks(vectorResult.nonTableItems, viewport);
    const blocks = layout.blocks.map(block => ({
        ...block,
        textSource: 'ocr',
        extractionMethod: 'ocr',
        ocrSource,
    }));
    const blockText = blocks.map(block => block.text).join('\n\n').trim();
    const tableText = tables.map(table => table.rows.map(row => row.join(' | ')).join('\n')).join('\n\n').trim();
    const text = [blockText, tableText].filter(Boolean).join('\n\n').trim();

    return {
        ...ocrResult,
        text: text || ocrResult.text,
        blocks,
        tables,
    };
}

export function createRapidOcrSession({ pythonExecutable = null, threads = 2, workerScript = WORKER_SCRIPT, isolate = true } = {}) {
    const executable = resolveRapidOcrPython(pythonExecutable);
    const boundedThreads = Math.max(1, Math.min(4, Number.isFinite(threads) ? Math.floor(threads) : 2));
    let child = null;
    let lineReader = null;
    let pendingLine = null;
    let queue = Promise.resolve();
    let closed = false;
    let initFailed = null;
    let workDir = null;

    function killWorker() {
        if (pendingLine) {
            const reject = pendingLine.reject;
            pendingLine = null;
            reject(new Error('RapidOCR worker terminated'));
        }
        if (lineReader) {
            try { lineReader.close(); } catch {}
            lineReader = null;
        }
        if (child) {
            try { child.kill('SIGKILL'); } catch {}
            child = null;
        }
    }

    function nextJsonLine(timeoutMs) {
        return new Promise((resolve, reject) => {
            if (!child || !lineReader) {
                reject(new Error('RapidOCR worker is not running'));
                return;
            }
            const timer = setTimeout(() => {
                if (pendingLine) {
                    pendingLine = null;
                    killWorker();
                    reject(new Error('RapidOCR worker timed out'));
                }
            }, Math.max(500, timeoutMs));
            pendingLine = {
                resolve: line => {
                    clearTimeout(timer);
                    resolve(line);
                },
                reject: err => {
                    clearTimeout(timer);
                    reject(err);
                },
            };
        });
    }

    async function ensureStarted(deadline) {
        if (closed) throw new Error('RapidOCR session is closed');
        if (initFailed) throw initFailed;
        if (child && !child.killed) return;

        workDir ||= await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-rapidocr-'));
        await fs.chmod(workDir, 0o700).catch(() => {});

        const spawnArgs = isolate ? ['-I', workerScript, String(boundedThreads)] : [workerScript, String(boundedThreads)];
        const proc = spawn(executable, spawnArgs, {
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            env: {
                ...process.env,
                OMP_NUM_THREADS: '1',
                MKL_NUM_THREADS: '1',
                PYTHONIOENCODING: 'utf-8',
            },
        });
        child = proc;
        proc.stderr?.resume();
        proc.stdin?.on('error', () => {});
        lineReader = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
        lineReader.on('line', line => {
            if (!pendingLine) return;
            const { resolve } = pendingLine;
            pendingLine = null;
            resolve(line);
        });
        proc.once('error', err => {
            if (pendingLine) {
                const { reject } = pendingLine;
                pendingLine = null;
                reject(err);
            }
            if (child === proc) child = null;
        });
        proc.once('exit', () => {
            if (pendingLine) {
                const { reject } = pendingLine;
                pendingLine = null;
                reject(new Error('RapidOCR worker exited unexpectedly'));
            }
            if (child === proc) child = null;
        });

        const remaining = deadline ? Math.max(1000, deadline - Date.now()) : 15_000;
        const handshakeRaw = await nextJsonLine(Math.min(remaining, 15_000));
        const handshake = JSON.parse(handshakeRaw);
        if (!handshake?.ready) {
            const err = new Error(handshake?.error || 'RapidOCR failed to initialize');
            initFailed = err;
            killWorker();
            throw err;
        }
    }

    async function runOne(pngBytes, pageNum, geometry, deadline) {
        const remaining = deadline ? deadline - Date.now() : OCR_TIMEOUT_MS;
        if (remaining <= 500) {
            return { ok: false, reason: 'RapidOCR timed out', blocks: [], text: '', lines: [], diagnostics: [], warnings: [] };
        }
        let tempPng = null;
        try {
            await ensureStarted(deadline);
            tempPng = path.join(workDir, `page-${pageNum}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.png`);
            await fs.writeFile(tempPng, pngBytes, { mode: 0o600 });
            const payload = JSON.stringify({
                pngPath: tempPng,
                pageWidth: geometry.pageWidth,
                pageHeight: geometry.pageHeight,
                pixelWidth: geometry.pixelWidth,
                pixelHeight: geometry.pixelHeight,
                x: geometry.x || 0,
                y: geometry.y || 0,
            });
            const timeLeft = deadline ? Math.max(500, deadline - Date.now()) : OCR_TIMEOUT_MS;
            const responsePromise = nextJsonLine(timeLeft);
            child.stdin.write(`${payload}\n`);
            const rawResponse = await responsePromise;
            const parsed = JSON.parse(rawResponse);
            if (!parsed?.ok) {
                return { ok: false, reason: parsed?.error || 'RapidOCR inference failed', blocks: [], text: '', lines: [], diagnostics: [], warnings: [] };
            }
            return buildRapidOcrResult(parsed.lines, pageNum, geometry);
        } catch (err) {
            return { ok: false, reason: err?.message || 'RapidOCR execution failed', blocks: [], text: '', lines: [], diagnostics: [], warnings: [] };
        } finally {
            if (tempPng) await fs.unlink(tempPng).catch(() => {});
        }
    }

    return {
        recognize(pngBytes, pageNum, geometry, deadline = Date.now() + OCR_TIMEOUT_MS) {
            const task = queue.then(() => runOne(pngBytes, pageNum, geometry, deadline));
            queue = task.catch(() => {});
            return task;
        },
        async close() {
            closed = true;
            if (child?.stdin && !child.stdin.destroyed) {
                try { child.stdin.end(); } catch {}
            }
            killWorker();
            if (workDir) {
                await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
                workDir = null;
            }
        },
    };
}
