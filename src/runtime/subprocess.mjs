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
        if (isParserErrorPayload(payload?.error)) {
            if (config.debug && stderr) console.error('[pdf-parser-worker]', stderr);
            throw new PdfDecompilerError(payload.error.code, payload.error.message, { parser: payload.error, enforcement });
        }
        throw crashed();
    }
    if (!payload.result || !Array.isArray(payload.result.pages) || !Number.isInteger(payload.result.totalPages)) throw crashed();
    return payload.result;
}

async function workingSet(pid) {
    if (!pid) return null;
    try {
        const windows = process.platform === 'win32';
        const { stdout } = windows
            ? await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,WorkingSetSize -ErrorAction Stop | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.WorkingSetSize)" }'], { timeout: 3000, windowsHide: true })
            : await execFileAsync('ps', ['-ax', '-o', 'pid=,ppid=,rss='], { timeout: 2000 });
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
    const monitor = setInterval(async () => {
        if (exited || stopping || monitoring) return;
        monitoring = true;
        const bytes = await workingSet(child.pid);
        if (bytes !== null && bytes > memoryBytes) stop('memory');
        monitoring = false;
    }, 250);
    try {
        const exit = await finished;
        if (!stopping && process.platform !== 'win32') stopping = killWorkerTree(child);
        await stopping;
        return { ...exit, stderr, reason };
    } finally {
        clearTimeout(timer);
        clearInterval(monitor);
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

export async function runRenderSubprocess(pdfBytes, config, options) {
    const work = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-render-'));
    await fs.chmod(work, 0o700).catch(() => {});
    const output = path.join(work, 'render.json');
    const worker = fileURLToPath(new URL('./render-worker.mjs', import.meta.url));
    const workerOptions = JSON.stringify({ ...options, inputBytes: pdfBytes.length });
    const usePrlimit = await linuxPrlimitAvailable();
    const command = usePrlimit ? '/usr/bin/prlimit' : process.execPath;
    const args = usePrlimit
        ? [`--as=${config.subprocessMemoryBytes}`, '--', process.execPath, ...boundedWasmFlags, worker, output, workerOptions]
        : [worker, output, workerOptions];
    try {
        const { code, stderr, reason } = await runPdfWorker(command, args, pdfBytes, {
            usePrlimit, timeoutMs: Math.min(config.extractionTimeoutMs, 30_000), memoryBytes: config.subprocessMemoryBytes,
        });
        if (reason === 'timeout') throw new PdfDecompilerError('subprocess_timeout', 'Page rendering exceeded the wall-clock limit.');
        if (reason === 'memory') throw new PdfDecompilerError('subprocess_memory_limit', 'Page rendering exceeded the memory threshold.');
        const payload = await fs.readFile(output, 'utf8').then(JSON.parse, () => null);
        if (code !== 0 || !payload?.ok) throw new PdfDecompilerError('render_failed', 'Page rendering failed.', config.debug ? { stderr, worker: payload?.error } : undefined);
        return { ...payload.result, enforcement: { wallClock: 'hard-runtime-termination', imageDimension: 'hard-runtime-enforced',
            memory: usePrlimit ? 'operating-system-enforced-per-process' : 'monitored-best-effort-then-termination',
            aggregateMemory: 'sampled-process-tree-working-set' } };
    } finally {
        await fs.rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
}
