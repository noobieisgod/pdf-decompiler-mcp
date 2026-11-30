import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { CacheManager } from '../src/cache/cache-manager.mjs';
import { resolveLocalPdf } from '../src/security/source.mjs';
import { runExtractionSubprocess, runPdfWorker } from '../src/runtime/subprocess.mjs';
import { temporaryConfig } from './helpers.mjs';

test('Windows drive casing and alternate separators resolve to the same allowed file', { skip: process.platform !== 'win32' }, async t => {
    const { root, config } = await temporaryConfig(t);
    const source = path.join(root, 'case.pdf');
    await fs.writeFile(source, '%PDF-1.7\n');
    const driveCase = `${source[0] === source[0].toUpperCase() ? source[0].toLowerCase() : source[0].toUpperCase()}${source.slice(1)}`;
    assert.equal((await resolveLocalPdf(driveCase.replaceAll('\\', '/'), config)).path.toLowerCase(), (await fs.realpath(source)).toLowerCase());
});

test('permission-denied roots fail without widening access', { skip: process.platform === 'win32' }, async t => {
    const { root, config } = await temporaryConfig(t, { cacheMode: 'persistent' });
    const denied = path.join(root, 'permission-denied');
    await fs.mkdir(denied, { mode: 0o700 });
    await fs.chmod(denied, 0o500);
    try {
        const cache = new CacheManager({ ...config, cache: { ...config.cache, directory: denied } });
        await assert.rejects(cache.init());
    } finally {
        await fs.chmod(denied, 0o700);
    }
});

test('failed child processing removes its owner-restricted temporary directory', async t => {
    const { root, config } = await temporaryConfig(t, { extractionTimeoutMs: 5000 });
    t.mock.method(os, 'tmpdir', () => root);
    await assert.rejects(runExtractionSubprocess(Buffer.from('%PDF-malformed'), config), { code: 'PDF_MALFORMED_UNKNOWN' });
    const after = (await fs.readdir(root)).filter(name => name.startsWith('pdf-decompiler-extract-'));
    assert.deepEqual(after, []);
});

for (const reason of ['timeout', 'memory']) {
    test(`worker ${reason} terminates its child and grandchild`, { timeout: 25_000 }, async t => {
        const { root } = await temporaryConfig(t);
        const leafPid = path.join(root, 'leaf.pid');
        const childPid = path.join(root, 'child.pid');
        const leaf = `const bytes = Buffer.alloc(96 * 1024 * 1024, 3); require('node:fs').writeFileSync(${JSON.stringify(leafPid)}, String(process.pid)); setInterval(() => bytes[0], 500);`;
        const branch = `const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(leaf)}], { stdio: 'ignore' }); require('node:fs').writeFileSync(${JSON.stringify(childPid)}, String(process.pid)); setInterval(() => child.pid, 500);`;
        const worker = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(branch)}], { stdio: 'ignore' }); setInterval(() => {}, 500);`;
        const pids = async () => Promise.all([childPid, leafPid].map(file => fs.readFile(file, 'utf8').then(Number, () => null)));
        const alive = pid => {
            try {
                process.kill(pid, 0);
                return process.platform === 'win32' || !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim().startsWith('Z');
            } catch (error) {
                if (error.code === 'ESRCH' || error.status === 1) return false;
                throw error;
            }
        };
        try {
            const result = await runPdfWorker(process.execPath, ['-e', worker], Buffer.alloc(0), {
                timeoutMs: reason === 'timeout' ? 4000 : 15_000,
                memoryBytes: (reason === 'memory' ? 160 : 1024) * 1024 * 1024,
            });
            assert.equal(result.reason, reason);
            const descendants = await pids();
            assert(descendants.every(Boolean), 'The child and grandchild both started');
            for (let attempt = 0; attempt < 20 && descendants.some(alive); attempt++) await delay(50);
            assert.deepEqual(descendants.map(alive), [false, false]);
        } finally {
            for (const pid of await pids()) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
        }
    });
}
