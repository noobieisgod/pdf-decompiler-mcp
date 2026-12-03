import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PdfDecompilerError } from '../core/errors.mjs';
import { isParserErrorPayload, parserErrorPayload } from './parser-errors.mjs';

const execFileAsync = promisify(execFile);
const MAX_OCR_RETRY_DIMENSION = 1800;
// V8's trap-handler guard reservations exceed the Linux worker address-space limit.
const boundedWasmFlags = process.allowedNodeEnvironmentFlags.has('--disable-wasm-trap-handler')
    ? ['--disable-wasm-trap-handler'] : [];

function parserFailure(code, details = {}) {
    const parser = parserErrorPayload(code, details.diagnosticId);
    return new PdfDecompilerError(parser.code, parser.message, { parser, ...(details.enforcement ? { enforcement: details.enforcement } : {}) });
}

export async function readExtractionWorkerResult({ output, exitCode, stderr = '', config, enforcement }) {
    const crashed = () => {
        if (config.debug && stderr) console.error('[pdf-parser-worker]', stderr);
        return parserFailure('PDF_PARSER_CRASH', { enforcement });
    };
    const stat = await fs.stat(output).catch(() => null);
    if (!stat || stat.size > Math.min(256 * 1024 * 1024, config.maxDecompressedBytes)) throw crashed();
    let payload;
    try {
        payload = JSON.parse(await fs.readFile(output, 'utf8'));
    } catch {
        throw crashed();
    }
    if (payload?.ok !== true || exitCode !== 0) {
        if (payload?.error?.code === 'ocr_unavailable') {
            throw new PdfDecompilerError('ocr_unavailable', payload.error.message || 'The configured OCR runtime is unavailable.', { enforcement });
        }
        if (isParserErrorPayload(payload?.error)) {
            if (config.debug && stderr) console.error('[pdf-parser-worker]', stderr);
            throw new PdfDecompilerError(payload.error.code, payload.error.message, { parser: payload.error, enforcement });
        }
        throw crashed();
    }
    if (!payload.result || !Array.isArray(payload.result.pages) || !Number.isInteger(payload.result.totalPages)) throw crashed();
    return payload.result;
}

async function workingSet(pid, signal = undefined) {
    if (!pid || signal?.aborted) return null;
    try {
        const windows = process.platform === 'win32';
        const { stdout } = windows
            ? await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize -ErrorAction Stop | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize)" }'], { timeout: 3000, windowsHide: true, signal })
            : await execFileAsync('ps', ['-ax', '-o', 'pid=,ppid=,rss='], { timeout: 2000, signal });
        const rss = new Map();
        const children = new Map();
        for (const line of stdout.split(/\r?\n/)) {
            const [id, parent, bytes] = line.trim().split(/\s+/).map(Number);
            if (!id || !Number.isFinite(bytes)) continue;
            rss.set(id, bytes);
            const siblings = children.get(parent) || [];
            siblings.push(id);
            children.set(parent, siblings);
        }
        if (!rss.has(pid)) return null;
        let total = 0;
        const tree = new Set([pid]);
        for (const id of tree) {
            total += rss.get(id);
            for (const child of children.get(id) || []) tree.add(child);
        }
        return total * (windows ? 1 : 1024);
    } catch {
        return null;
    }
}

async function linuxPrlimitAvailable() {
    return process.platform === 'linux' && fs.access('/usr/bin/prlimit').then(() => true, () => false);
}

function workerSpawnOptions(usePrlimit) {
    // Keep glibc allocator arenas from using up the bounded virtual address space.
    const env = usePrlimit ? { MALLOC_ARENA_MAX: '1', ...process.env } : process.env;
    return { env, stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' };
}

async function killWorkerTree(child) {
    if (!child.pid) return;
    if (process.platform === 'win32') {
        try {
            await execFileAsync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { timeout: 5000, windowsHide: true });
        } catch {
            child.kill('SIGKILL');
        }
    } else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) {
            if (error.code !== 'ESRCH') child.kill('SIGKILL');
        }
    }
}

export async function runPdfWorker(command, args, pdfBytes, { usePrlimit, timeoutMs, memoryBytes }) {
    const child = spawn(command, args, workerSpawnOptions(usePrlimit));
    let stderr = '';
    let reason;
    let stopping;
    let monitoring = false;
    let exited = false;
    const stop = cause => {
        if (exited || stopping) return;
        reason = cause;
        stopping = killWorkerTree(child);
    };
    child.stderr.on('data', chunk => { stderr = `${stderr}${chunk}`.slice(-16_384); });
    const finished = new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('exit', (code, signal) => { exited = true; resolve({ code, signal }); });
    });
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') stop('input'); });
    child.stdin.end(pdfBytes);
    const timer = setTimeout(() => stop('timeout'), timeoutMs);
    const monitorAbort = new AbortController();
    const tightCap = memoryBytes < 128 * 1024 * 1024;
    const pollMs = process.platform === 'win32' && !tightCap ? 1500 : 250;
    const initialDelayMs = process.platform === 'win32' && !tightCap ? 750 : 250;
    let monitorTimer = null;
    const poll = async () => {
        if (exited || stopping || monitoring) return;
        monitoring = true;
        const bytes = await workingSet(child.pid, monitorAbort.signal);
        if (!exited && bytes !== null && bytes > memoryBytes) stop('memory');
        monitoring = false;
        if (!exited && !stopping) {
            monitorTimer = setTimeout(poll, pollMs);
            monitorTimer.unref?.();
        }
    };
    monitorTimer = setTimeout(poll, initialDelayMs);
    monitorTimer.unref?.();
    try {
        const exit = await finished;
        monitorAbort.abort();
        if (!stopping && (process.platform !== 'win32' || exit.code !== 0 || exit.signal)) stopping = killWorkerTree(child);
        await stopping;
        return { ...exit, stderr, reason };
    } finally {
        monitorAbort.abort();
        clearTimeout(timer);
        if (monitorTimer) clearTimeout(monitorTimer);
    }
}

export async function runExtractionSubprocess(pdfBytes, config, options = {}) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-extract-'));
    await fs.chmod(work, 0o700).catch(() => {});
    const output = path.join(work, 'result.json');
    const worker = fileURLToPath(new URL('./extract-worker.mjs', import.meta.url));
    const workerOptions = JSON.stringify({
        inputBytes: pdfBytes.length,
        pages: options.pages,
        maxImageDim: Math.min(options.maxImageDim || 1200, 4096),
        maxOcrRetryDim: Math.min(options.maxImageDim ?? MAX_OCR_RETRY_DIMENSION, MAX_OCR_RETRY_DIMENSION),
        maxPages: config.maxPages,
        ocrPolicy: config.ocrPolicy,
        ocrEngine: config.ocrEngine || 'tesseract',
        rapidocrPython: config.rapidocrPython || null,
        ocrThreads: config.ocrThreads || 2,
        ocrLanguages: config.ocrLanguages,
        maxDecompressedBytes: config.maxDecompressedBytes,
        timeBudgetMs: Math.max(1000, config.extractionTimeoutMs - 2000),
    });
    const usePrlimit = await linuxPrlimitAvailable();
    const command = usePrlimit ? '/usr/bin/prlimit' : process.execPath;
    const args = usePrlimit
        ? [`--as=${config.subprocessMemoryBytes}`, '--', process.execPath, ...boundedWasmFlags, worker, output, workerOptions]
        : [worker, output, workerOptions];
    const enforcement = {
        wallClock: 'hard-runtime-termination',
        documentSize: 'hard-pre-enforced',
        pageCount: 'hard-runtime-enforced-before-page-processing',
        imageDimension: 'hard-runtime-enforced',
        decompression: 'hard-runtime-enforced-at-page-boundaries',
        memory: usePrlimit ? 'operating-system-enforced-per-process' : 'monitored-best-effort-then-termination',
        aggregateMemory: 'sampled-process-tree-working-set',
    };
    try {
        const { code, signal, stderr, reason } = await runPdfWorker(command, args, pdfBytes, {
            usePrlimit, timeoutMs: config.extractionTimeoutMs, memoryBytes: config.subprocessMemoryBytes,
        });
        if (reason === 'timeout') throw parserFailure('PDF_PARSER_TIMEOUT', { enforcement });
        if (reason === 'memory') throw new PdfDecompilerError('subprocess_memory_limit', 'PDF decomposition exceeded the memory threshold.', { enforcement });
        if (config.debug && signal) console.error('[pdf-parser-worker] exit signal:', signal);
        return { result: await readExtractionWorkerResult({ output, exitCode: code, stderr, config, enforcement }), diagnostics: { enforcement } };
    } finally {
        await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
}

const MAX_RENDER_RESULT_BYTES = 64 * 1024 * 1024;
const RENDER_POOL_IDLE_MS = 30_000;
let renderPool = null;

class RenderWorkerPool {
    constructor() {
        this.child = null;
        this.buffer = '';
        this.pending = null;
        this.queue = Promise.resolve();
        this.nextId = 1;
        this.idleTimer = null;
    }

    clearIdle() {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    scheduleIdle() {
        this.clearIdle();
        this.idleTimer = setTimeout(() => { void this.shutdown(); }, RENDER_POOL_IDLE_MS);
        this.idleTimer.unref?.();
    }

    ensureStarted() {
        if (this.child && this.child.exitCode === null && !this.child.killed) return;
        const worker = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));
        const child = spawn(process.execPath, [worker, '--pool'], {
            env: process.env,
            stdio: ['pipe', 'pipe', 'pipe'],
            windowsHide: true,
            detached: process.platform !== 'win32',
        });
        this.child = child;
        this.buffer = '';
        this.stderrBuffer = '';
        this.renderCount = 0;
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => {
            if (this.child !== child) return;
            this.buffer += chunk;
            let nl = this.buffer.indexOf('\n');
            while (nl >= 0) {
                const line = this.buffer.slice(0, nl).trim();
                this.buffer = this.buffer.slice(nl + 1);
                if (line && this.pending?.child === child) {
                    try {
                        const msg = JSON.parse(line);
                        if (msg.id === this.pending.id) {
                            const current = this.pending;
                            this.pending = null;
                            current.resolve(msg);
                        }
                    } catch { /* ignore malformed stdout */ }
                }
                nl = this.buffer.indexOf('\n');
            }
        });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => {
            if (this.stderrBuffer.length < 16_384) this.stderrBuffer += chunk;
        });
        child.stdin.on('error', err => {
            if (this.pending?.child === child) {
                const current = this.pending;
                this.pending = null;
                void this.shutdown();
                current.reject(err);
            }
        });
        child.once('error', err => {
            if (this.child === child) this.child = null;
            if (this.pending?.child === child) {
                const current = this.pending;
                this.pending = null;
                current.reject(err);
            }
        });
        child.once('exit', () => {
            if (this.child === child) this.child = null;
            if (this.pending?.child === child) {
                const current = this.pending;
                this.pending = null;
                current.reject(new Error('Render worker exited unexpectedly'));
            }
        });
    }

    async render(request, { timeoutMs, memoryBytes }) {
        const run = async () => {
            this.clearIdle();
            this.ensureStarted();
            const child = this.child;
            const id = this.nextId++;
            this.renderCount += 1;
            let timer;
            try {
                const response = await new Promise((resolve, reject) => {
                    this.pending = { id, child, resolve, reject };
                    timer = setTimeout(() => {
                        if (this.pending?.id === id && this.pending?.child === child) {
                            this.pending = null;
                            void this.shutdown();
                            reject(Object.assign(new Error('timeout'), { renderReason: 'timeout' }));
                        }
                    }, timeoutMs);
                    child.stdin.write(`${JSON.stringify({ id, ...request })}\n`, err => {
                        if (err && this.pending?.id === id && this.pending?.child === child) {
                            this.pending = null;
                            void this.shutdown();
                            reject(err);
                        }
                    });
                });
                // Avoid spawning PowerShell CIM on every warm Windows render; sample periodically.
                if (process.platform !== 'win32' || this.renderCount % 8 === 1) {
                    const bytes = await workingSet(child.pid);
                    if (bytes !== null && bytes > memoryBytes) {
                        await this.shutdown();
                        throw Object.assign(new Error('memory'), { renderReason: 'memory' });
                    }
                }
                return response;
            } finally {
                if (timer) clearTimeout(timer);
                if (this.child) this.scheduleIdle();
            }
        };
        const next = this.queue.then(run, run);
        this.queue = next.catch(() => {});
        return next;
    }

    async shutdown() {
        this.clearIdle();
        const child = this.child;
        this.child = null;
        if (!child) return;
        try { child.stdin.end(); } catch { /* ignore */ }
        await killWorkerTree(child).catch(() => {});
    }
}

export async function closeRenderWorkerPool() {
    if (renderPool) {
        const pool = renderPool;
        renderPool = null;
        await pool.shutdown();
    }
}

export async function runRenderSubprocess(pdfBytes, config, options) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-render-'));
    await fs.chmod(work, 0o700).catch(() => {});
    const output = path.join(work, 'render.json');
    const usePrlimit = await linuxPrlimitAvailable();
    const timeoutMs = Math.min(config.extractionTimeoutMs, 30_000);
    const enforcement = {
        wallClock: 'hard-runtime-termination',
        imageDimension: 'hard-runtime-enforced',
        memory: usePrlimit ? 'operating-system-enforced-per-process' : 'monitored-best-effort-then-termination',
        aggregateMemory: 'sampled-process-tree-working-set',
    };
    try {
        let code = 0;
        let stderr = '';
        let reason;
        if (!usePrlimit) {
            let pdfPath = options.pdfPath;
            if (!pdfPath) {
                pdfPath = path.join(work, 'source.pdf');
                await fs.writeFile(pdfPath, pdfBytes, { mode: 0o600 });
            }
            renderPool ||= new RenderWorkerPool();
            try {
                const reply = await renderPool.render(
                    { pdfPath, page: options.page, bbox: options.bbox || null, format: options.format, maxDimension: options.maxDimension, outputPath: output },
                    { timeoutMs, memoryBytes: config.subprocessMemoryBytes },
                );
                if (!reply?.ok) code = 1;
            } catch (error) {
                reason = error?.renderReason;
                if (!reason) code = 1;
            }
        } else {
            const worker = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));
            const inputBuffer = pdfBytes ?? Buffer.alloc(0);
            const workerOptions = JSON.stringify({ ...options, inputBytes: inputBuffer.length });
            const args = [`--as=${config.subprocessMemoryBytes}`, '--', process.execPath, ...boundedWasmFlags, worker, output, workerOptions];
            const res = await runPdfWorker('/usr/bin/prlimit', args, inputBuffer, {
                usePrlimit, timeoutMs, memoryBytes: config.subprocessMemoryBytes,
            });
            code = res.code;
            stderr = res.stderr;
            reason = res.reason;
        }
        if (reason === 'timeout') throw new PdfDecompilerError('subprocess_timeout', 'Page rendering exceeded the wall-clock limit.');
        if (reason === 'memory') throw new PdfDecompilerError('subprocess_memory_limit', 'Page rendering exceeded the memory threshold.');
        const stat = await fs.stat(output).catch(() => null);
        if (!stat || stat.size > MAX_RENDER_RESULT_BYTES) throw new PdfDecompilerError('render_failed', 'Page rendering failed.');
        const payload = await fs.readFile(output, 'utf8').then(JSON.parse, () => null);
        if (code !== 0 || !payload?.ok) throw new PdfDecompilerError('render_failed', 'Page rendering failed.', config.debug ? { stderr, worker: payload?.error } : undefined);
        return { ...payload.result, enforcement };
    } finally {
        await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
}
