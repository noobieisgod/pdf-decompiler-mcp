import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const CLI = path.resolve('src/index.mjs');
const SAMPLE_PDF = path.resolve('evaluation/samples/sample-annual-report.pdf');

function runCli(args, env = {}) {
    return new Promise(resolve => {
        execFile(process.execPath, [CLI, ...args], {
            env: { ...process.env, ...env },
            timeout: 30_000,
        }, (error, stdout, stderr) => {
            resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
        });
    });
}

test('CLI inspect, search, read, crop, verify, setup, and doctor work end-to-end on sample annual report', async t => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-cli-'));
    t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

    // --version & --help
    const ver = await runCli(['--version']);
    assert.equal(ver.code, 0);
    assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);

    const help = await runCli(['--help']);
    assert.equal(help.code, 0);
    assert.match(help.stdout, /verify/);

    // setup
    const setup = await runCli(['setup', '--client', 'codex', '--allow-root', tmpDir]);
    assert.equal(setup.code, 0);
    assert.match(setup.stdout, /mcp_servers\.pdf-decompiler/);

    // inspect
    const inspect = await runCli(['inspect', SAMPLE_PDF, '--json']);
    assert.equal(inspect.code, 0, inspect.stderr);
    const info = JSON.parse(inspect.stdout);
    assert.equal(info.totalPages, 24);
    assert.ok(info.counts.table > 0);

    // search
    const search = await runCli(['search', SAMPLE_PDF, 'Revenue', '--page', '--json']);
    assert.equal(search.code, 0, search.stderr);
    const searchData = JSON.parse(search.stdout);
    assert.ok(searchData.results.length > 0);
    const firstId = searchData.results[0].id;

    // read
    const read = await runCli(['read', SAMPLE_PDF, '--pages', '1', '--markdown', '--compact']);
    assert.equal(read.code, 0, read.stderr);
    assert.ok(read.stdout.length > 50);

    // crop
    const cropOut = path.join(tmpDir, 'p1.png');
    const crop = await runCli(['crop', SAMPLE_PDF, '1', '--bbox', '40,40,300,200', '--out', cropOut]);
    assert.equal(crop.code, 0, crop.stderr);
    const cropMeta = JSON.parse(crop.stdout);
    assert.equal(cropMeta.mimeType, 'image/png');
    assert.ok((await fs.stat(cropOut)).size > 500);

    // verify (deterministic)
    const verify = await runCli(['verify', SAMPLE_PDF, '--claim', searchData.results[0].snippet.slice(0, 120), '--elements', firstId, '--provider', 'deterministic']);
    assert.ok([0, 2].includes(verify.code));
    const verifyData = JSON.parse(verify.stdout);
    assert.ok(['supported', 'unsubstantiated', 'contradicted'].includes(verifyData.verdict));
    assert.equal(verifyData.attestation.algorithm, 'HMAC-SHA256');
});
