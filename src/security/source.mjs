import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { PdfDecompilerError } from '../core/errors.mjs';
import { parserErrorPayload } from '../runtime/parser-errors.mjs';

const WINDOWS_DEVICE = /^(?:\\\\[.?]\\|\\\\\?\\GLOBALROOT|(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$))/i;
const WINDOWS_RESERVED_COMPONENT = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const POSIX_SPECIAL_ROOTS = ['/dev', '/proc', '/sys'];

function normalizeCompare(value) {
    const normalized = path.normalize(path.resolve(value));
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

function windowsPathRoot(normalizedPath) {
    return path.win32.parse(normalizedPath).root.replace(/[\\/]+$/, '');
}

export function isPathInside(root, candidate) {
    const normRoot = normalizeCompare(root);
    const normCandidate = normalizeCompare(candidate);
    if (process.platform === 'win32' && windowsPathRoot(normRoot) !== windowsPathRoot(normCandidate)) {
        return false;
    }
    const rel = path.relative(normRoot, normCandidate);
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !rel.startsWith('../') && !path.isAbsolute(rel));
}

function isUncPath(value) {
    return process.platform === 'win32' && (/^\\\\/.test(value) || /^\/\//.test(value));
}

async function canonicalRoot(root) {
    try {
        return await fs.realpath(path.resolve(root));
    } catch {
        return null;
    }
}

async function resolveLocalPath(target, config, { kind }) {
    const isDir = kind === 'directory';
    if (typeof target !== 'string' || !target || target.includes('\0')) {
        throw new PdfDecompilerError('path_denied', isDir ? 'The local folder path is invalid.' : 'The local path is invalid.');
    }
    if (process.platform === 'win32' && WINDOWS_DEVICE.test(target)) {
        throw new PdfDecompilerError('path_denied', 'Device and special paths are not allowed.');
    }
    if (process.platform === 'win32') {
        const components = target.replace(/^[A-Za-z]:/, '').split(/[\\/]+/).filter(Boolean);
        if (components.some(component => WINDOWS_RESERVED_COMPONENT.test(component)) || target.slice(2).includes(':')) {
            throw new PdfDecompilerError('path_denied', 'Reserved names and alternate data streams are not allowed.');
        }
    }
    if (isUncPath(target) && !config.allowUnc) throw new PdfDecompilerError('path_denied', 'UNC paths are disabled.');
    const resolved = await fs.realpath(path.resolve(target)).catch(() => {
        throw new PdfDecompilerError('source_not_found', isDir ? 'The local folder does not exist.' : 'The local PDF does not exist.');
    });
    if (isUncPath(resolved) && !config.allowUnc) throw new PdfDecompilerError('path_denied', 'UNC paths are disabled.');
    if (process.platform !== 'win32' && POSIX_SPECIAL_ROOTS.some(root => isPathInside(root, resolved))) {
        throw new PdfDecompilerError('path_denied', 'Device and special filesystem paths are not allowed.');
    }
    const stat = await fs.stat(resolved);
    if (isDir ? !stat.isDirectory() : !stat.isFile()) {
        throw new PdfDecompilerError('path_denied', isDir ? 'The target must be a directory.' : 'The source must be a regular file.');
    }
    const denyRoots = (await Promise.all(config.denyRoots.map(canonicalRoot))).filter(Boolean);
    if (denyRoots.some(root => isPathInside(root, resolved))) {
        throw new PdfDecompilerError('path_denied', isDir ? 'The local folder is denied by policy.' : 'The local path is denied by policy.');
    }
    if (!config.unrestrictedLocalAccess) {
        const allowRoots = (await Promise.all(config.allowRoots.map(canonicalRoot))).filter(Boolean);
        if (!allowRoots.some(root => isPathInside(root, resolved))) {
            throw new PdfDecompilerError('path_denied', isDir ? 'The local folder is outside configured allow roots.' : 'The local path is outside configured allow roots.');
        }
    }
    if (!isDir && stat.size > config.maxDocumentBytes) {
        throw new PdfDecompilerError('document_too_large', 'The PDF exceeds the configured size limit.');
    }
    return isDir ? resolved : { path: resolved, size: stat.size };
}

export async function resolveLocalPdf(source, config) {
    return resolveLocalPath(source, config, { kind: 'file' });
}

export async function resolveLocalDirectory(folder, config) {
    return resolveLocalPath(folder, config, { kind: 'directory' });
}

const blockedAddresses = new net.BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blockedAddresses.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
    ['::', 128], ['::1', 128], ['::', 96], ['::ffff:0:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
    ['100::', 64], ['2001::', 32], ['2001:db8::', 32],
    ['2002::', 16], ['fc00::', 7], ['fec0::', 10], ['fe80::', 10], ['ff00::', 8],
]) {
    blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

export function ipDenied(ip) {
    const value = String(ip || '').toLowerCase().split('%')[0];
    if (!net.isIP(value)) return true;
    try {
        const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(value);
        if (mapped) return !net.isIPv4(mapped[1]) || blockedAddresses.check(mapped[1], 'ipv4');
        const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(value);
        if (hexMapped) {
            const hi = parseInt(hexMapped[1], 16);
            const lo = parseInt(hexMapped[2], 16);
            const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
            return !net.isIPv4(ipv4) || blockedAddresses.check(ipv4, 'ipv4');
        }
        if (net.isIPv4(value)) return blockedAddresses.check(value, 'ipv4');
        if (net.isIPv6(value)) return blockedAddresses.check(value, 'ipv6');
        return true;
    } catch {
        return true;
    }
}

async function validateRemoteUrl(url, lookup = dns.lookup) {
    if (url.protocol !== 'https:') throw new PdfDecompilerError('url_denied', 'Only HTTPS PDF URLs are allowed.');
    if (url.username || url.password) throw new PdfDecompilerError('url_denied', 'URL credentials are not allowed.');
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const records = net.isIP(hostname) ? [{ address: hostname }] : await lookup(hostname, { all: true, verbatim: true });
    if (!records.length || records.some(record => ipDenied(record.address))) {
        throw new PdfDecompilerError('url_denied', 'The URL resolves to a prohibited network address.');
    }
    return records.map(record => ({ address: record.address, family: record.family || net.isIP(record.address) }));
}

function requestPinned(url, records, timeoutMs) {
    return new Promise((resolve, reject) => {
        const controller = new AbortController();
        let settled = false;
        let activeResponse = null;
        const cleanup = () => clearTimeout(timer);
        const timer = setTimeout(() => {
            const timeoutError = new PdfDecompilerError('fetch_timeout', 'The HTTPS source exceeded the download deadline.');
            controller.abort(timeoutError);
            request.destroy(timeoutError);
            activeResponse?.destroy?.(timeoutError);
            if (!settled) {
                settled = true;
                reject(timeoutError);
            }
        }, timeoutMs);
        timer.unref?.();
        const request = https.request(url, {
            method: 'GET',
            headers: { accept: 'application/pdf' },
            signal: controller.signal,
            servername: net.isIP(url.hostname.replace(/^\[|\]$/g, '')) ? undefined : url.hostname,
            lookup(_hostname, options, callback) {
                if (options?.all) callback(null, records);
                else callback(null, records[0].address, records[0].family);
            },
        }, response => {
            activeResponse = response;
            response.once('close', cleanup);
            response.once('end', cleanup);
            response.once('error', cleanup);
            if (!settled) {
                settled = true;
                resolve(response);
            }
        });
        request.once('error', error => {
            cleanup();
            if (!settled) {
                settled = true;
                reject(controller.signal.aborted
                    ? new PdfDecompilerError('fetch_timeout', 'The HTTPS source exceeded the download deadline.')
                    : error);
            }
        });
        request.end();
    });
}

export async function fetchRemotePdf(source, config, options = {}) {
    let url;
    try { url = new URL(source); } catch { throw new PdfDecompilerError('invalid_source', 'The source must be a local path or HTTPS URL.'); }
    const timeoutMs = options.timeoutMs ?? config?.remote?.timeoutMs ?? 30_000;
    const deadline = Date.now() + timeoutMs;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
        const remainingMs = Math.max(1, deadline - Date.now());
        if (Date.now() >= deadline) throw new PdfDecompilerError('fetch_timeout', 'The HTTPS source exceeded the download deadline.');
        const records = await validateRemoteUrl(url, options.lookup);
        const response = await (options.request || requestPinned)(url, records, remainingMs);
        if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
            response.resume();
            const location = response.headers.location;
            if (!location || redirects === 5) throw new PdfDecompilerError('redirect_denied', 'The PDF URL exceeded the redirect limit.');
            try {
                url = new URL(location, url);
            } catch {
                throw new PdfDecompilerError('remote_fetch_failed', 'Invalid redirect location.');
            }
            continue;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
            response.resume();
            throw new PdfDecompilerError('fetch_failed', `The HTTPS source returned status ${response.statusCode}.`);
        }
        const contentLength = Number(response.headers['content-length'] || 0);
        if (contentLength > config.maxDocumentBytes) {
            response.destroy?.();
            throw new PdfDecompilerError('document_too_large', 'The PDF exceeds the configured size limit.');
        }
        const chunks = [];
        let total = 0;
        for await (const chunk of response) {
            if (Date.now() >= deadline) {
                response.destroy?.();
                throw new PdfDecompilerError('fetch_timeout', 'The HTTPS source exceeded the download deadline.');
            }
            total += chunk.length;
            if (total > config.maxDocumentBytes) {
                response.destroy();
                throw new PdfDecompilerError('document_too_large', 'The PDF exceeds the configured size limit.');
            }
            chunks.push(chunk);
        }
        return { bytes: Buffer.concat(chunks), sourceUrl: url.toString() };
    }
    throw new PdfDecompilerError('fetch_failed', 'The HTTPS source could not be loaded.');
}

function hasXrefHeader(head) {
    return head.startsWith('xref') || /^\d+\s+\d+\s+obj\b/.test(head);
}

export function validatePdfBytes(bytes, config) {
    if (bytes.length > config.maxDocumentBytes) throw new PdfDecompilerError('document_too_large', 'The PDF exceeds the configured size limit.');
    if (bytes.length < 5 || bytes.subarray(0, Math.min(bytes.length, 1024)).indexOf('%PDF-') < 0) {
        const parser = parserErrorPayload('PDF_INVALID_SIGNATURE');
        throw new PdfDecompilerError(parser.code, parser.message, { parser });
    }
    const tail = bytes.subarray(Math.max(0, bytes.length - 4096)).toString('latin1');
    if (!/%%EOF\s*$/.test(tail)) {
        const parser = parserErrorPayload('PDF_TRUNCATED');
        throw new PdfDecompilerError(parser.code, parser.message, { parser });
    }
    const startMatch = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail);
    if (!startMatch) {
        const parser = parserErrorPayload('PDF_INVALID_STARTXREF');
        throw new PdfDecompilerError(parser.code, parser.message, { parser });
    }
    const offset = Number(startMatch[1]);
    const xrefHead = bytes.subarray(offset, Math.min(bytes.length, offset + 4096)).toString('latin1');
    if (!Number.isSafeInteger(offset) || offset < 5 || offset >= bytes.length || !hasXrefHeader(xrefHead)) {
        const parser = parserErrorPayload('PDF_INVALID_STARTXREF');
        throw new PdfDecompilerError(parser.code, parser.message, { parser });
    }
    if (xrefHead.startsWith('xref')) {
        const lines = xrefHead.split(/\r\n|\r|\n/);
        if (/^xref[ \t]*$/.test(lines[0] || '')) {
            const section = /^(\d+)\s+(\d+)\s*$/.exec(lines[1] || '');
            if (section && /^\d{10}\s+\d{5}\s+[fn]\s*$/.test(lines[2] || '')) return;
            // The isolated parser resolves the trailer and cross-reference chain.
            if (section && /^0+$/.test(section[2])) {
                const previous = /^trailer\s*<<[\s\S]*?\/Prev\s+(\d+)(?=[\s/>])/.exec(lines.slice(2).join('\n'));
                const priorOffset = Number(previous?.[1]);
                if (Number.isSafeInteger(priorOffset) && priorOffset >= 5 && priorOffset < offset
                    && hasXrefHeader(bytes.subarray(priorOffset, Math.min(offset, priorOffset + 64)).toString('latin1'))) return;
            }
        }
        const parser = parserErrorPayload('PDF_INVALID_XREF');
        throw new PdfDecompilerError(parser.code, parser.message, { parser });
    }
}

export async function loadPdfSource(source, config) {
    if (/^https:/i.test(source)) {
        const loaded = await fetchRemotePdf(source, config);
        validatePdfBytes(loaded.bytes, config);
        return loaded;
    }
    const local = await resolveLocalPdf(source, config);
    const bytes = await fs.readFile(local.path);
    validatePdfBytes(bytes, config);
    return { bytes, sourcePath: local.path };
}
