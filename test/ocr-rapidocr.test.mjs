import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config/runtime.mjs';
import { parseArgs, runDoctor } from '../src/index.mjs';
import { buildRapidOcrResult, clearRapidOcrProbeCache, createRapidOcrSession, detectRapidOcr, extractRapidOcrTables } from '../src/extract/ocr-rapidocr.mjs';
import { extractRasterRuleVectors } from '../src/extract/raster-rules.mjs';
import { createCanvas, fillCanvasWhite } from '../src/pdf/canvas.mjs';
import { extractionFingerprint } from '../src/model/canonical.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { OutputSchemas } from '../src/server/schemas.mjs';
import { temporaryConfig } from './helpers.mjs';

test('ocrEngine config, CLI parsing, and cache generation fingerprint isolation', () => {
    const def = loadConfig({ rapidocrPython: null });
    assert.equal(def.ocrEngine, 'tesseract');
    assert.equal(def.ocrThreads, 2);
    assert.equal(def.rapidocrPython, null);

    const rapid = loadConfig({ ocrEngine: 'rapidocr', ocrThreads: 3, rapidocrPython: '/opt/venv/bin/python' });
    assert.equal(rapid.ocrEngine, 'rapidocr');
    assert.equal(rapid.ocrThreads, 3);
    assert.equal(rapid.rapidocrPython, '/opt/venv/bin/python');

    assert.throws(() => loadConfig({ ocrEngine: 'unknown' }), /ocrEngine/);
    assert.throws(() => loadConfig({ ocrThreads: 5 }), /ocrThreads/);
    assert.throws(() => loadConfig({ rapidocrPython: '   ' }), /rapidocrPython/);

    const parsed = parseArgs(['--ocr-engine', 'rapidocr', '--ocr-threads', '1', '--rapidocr-python', 'python3']);
    assert.deepEqual(parsed, { ocrEngine: 'rapidocr', ocrThreads: 1, rapidocrPython: 'python3' });

    // Default Tesseract fingerprint must remain identical whether ocrEngine is omitted or explicit.
    const legacyCfg = { ...def };
    delete legacyCfg.ocrEngine;
    assert.equal(extractionFingerprint(legacyCfg, 'deps'), extractionFingerprint(def, 'deps'));
    // Opt-in RapidOCR gets an isolated cache generation when OCR is active, and shares cache when ocrPolicy is off.
    assert.notEqual(extractionFingerprint(def, 'deps'), extractionFingerprint(rapid, 'deps'));
    assert.equal(
        extractionFingerprint({ ...def, ocrPolicy: 'off' }, 'deps'),
        extractionFingerprint({ ...rapid, ocrPolicy: 'off' }, 'deps'),
    );
});

test('buildRapidOcrResult clamps bboxes, orders columns, enforces confidence gates, and emits schema-valid warnings', () => {
    const rawLines = [
        // Right column listed before left column to verify XY-Cut++ ordering
        { text: 'Right column summary text here', confidence: 0.96, bbox: [320, 60, 560, 76] },
        { text: 'Right column second line values', confidence: 0.94, bbox: [320, 84, 560, 100] },
        { text: 'Left column primary heading text', confidence: 0.98, bbox: [-10, 60, 260, 76] },
        { text: 'Left column revenue 12,450.00', confidence: 0.82, bbox: [40, 84, 260, 100] },
        // Invalid entries that must be dropped safely
        { text: '   ', confidence: 0.99, bbox: [10, 10, 50, 20] },
        { text: 'bad conf', confidence: 1.5, bbox: [10, 10, 50, 20] },
        { text: 'inverted box', confidence: 0.95, bbox: [100, 100, 90, 110] },
    ];
    const result = buildRapidOcrResult(rawLines, 1, { pageWidth: 612, pageHeight: 792 });
    assert.equal(result.ok, true);
    assert.equal(result.lines.length, 4);
    assert.ok(result.blocks.every(b => b.bbox.x >= 0 && b.bbox.x + b.bbox.width <= 612));
    assert.ok(result.blocks.every(b => b.textSource === 'ocr' && b.extractionMethod === 'ocr'));
    // Left column must precede right column
    assert.ok(result.text.indexOf('Left column primary heading') < result.text.indexOf('Right column summary'));
    // Low-confidence numeric line triggers ocr_uncertain_numbers warning, NOT invalid ocr diagnostics
    assert.equal(result.warnings.length, 1);
    assert.equal(result.warnings[0].code, 'ocr_uncertain_numbers');
    assert.equal(typeof result.warnings[0].message, 'string');
    assert.equal(result.diagnostics.length, 0);

    // High-confidence numeric line emits zero warnings
    const confident = buildRapidOcrResult([
        { text: 'Revenue reached 12,450 million dollars', confidence: 0.97, bbox: [40, 60, 320, 76] },
        { text: 'Operating margin improved by 3.2 percent', confidence: 0.95, bbox: [40, 84, 320, 100] },
    ], 1, { pageWidth: 612, pageHeight: 792 });
    assert.equal(confident.ok, true);
    assert.equal(confident.warnings.length, 0);
    assert.deepEqual(confident.diagnostics, [{ code: 'ocr_low_sample_count', sampleCount: 2 }]);

    // High-confidence math/formula lines pass structured fallback while symbol-noise rejects
    const mathPage = buildRapidOcrResult([
        { text: 'Let f(x) = x^2 + 2x + 1 for x > 0', confidence: 0.94, bbox: [40, 60, 320, 76] },
        { text: 'Then g(n) = a_1 + b_2 = 2n - 1', confidence: 0.92, bbox: [40, 84, 320, 100] },
        { text: 'Q.E.D. for all k >= 1 and m <= n', confidence: 0.95, bbox: [40, 108, 320, 124] },
    ], 1, { pageWidth: 612, pageHeight: 792 });
    assert.equal(mathPage.ok, true);
    assert.equal(mathPage.warnings.length, 0);

    const symbolNoise = buildRapidOcrResult([
        { text: '@@@@ ### $$$ === ////', confidence: 0.96, bbox: [40, 60, 320, 76] },
        { text: '%%%% ^^^ &&& *** ----', confidence: 0.95, bbox: [40, 84, 320, 100] },
        { text: '~~~~ ||| +++ === ....', confidence: 0.94, bbox: [40, 108, 320, 124] },
    ], 1, { pageWidth: 612, pageHeight: 792 });
    assert.equal(symbolNoise.ok, false);

    // Low mean confidence rejects cleanly
    const rejected = buildRapidOcrResult([
        { text: 'Garbled faint scan text one', confidence: 0.41, bbox: [40, 60, 240, 76] },
        { text: 'Garbled faint scan text two', confidence: 0.45, bbox: [40, 84, 240, 100] },
    ], 1, { pageWidth: 612, pageHeight: 792 });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.blocks.length, 0);
});

test('createRapidOcrSession serializes concurrent calls, enforces timeouts, and fails soft on worker errors', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rapidocr-mock-'));
    try {
        // 1. Healthy mock worker handling concurrent Promise.all requests
        const okWorker = path.join(tmpDir, 'ok-worker.mjs');
        await fs.writeFile(okWorker, `
import readline from 'node:readline';
console.log(JSON.stringify({ ready: true, engine: 'rapidocr' }));
const rl = readline.createInterface({ input: process.stdin });
let count = 0;
rl.on('line', line => {
    count += 1;
    const req = JSON.parse(line);
    console.log(JSON.stringify({
        ok: true,
        lines: [
            { text: 'Quarterly report section ' + count + ' with verified prose text', confidence: 0.96, bbox: [40, 60, 420, 78] },
            { text: 'Total revenue was 9,876 million in fiscal year', confidence: 0.94, bbox: [40, 86, 420, 104] },
        ],
    }));
});
`);
        const session = createRapidOcrSession({
            pythonExecutable: process.execPath,
            workerScript: okWorker,
            isolate: false,
        });
        try {
            const [r1, r2] = await Promise.all([
                session.recognize(Buffer.from('fake-png-1'), 1, { pageWidth: 612, pageHeight: 792, pixelWidth: 612, pixelHeight: 792 }),
                session.recognize(Buffer.from('fake-png-2'), 2, { pageWidth: 612, pageHeight: 792, pixelWidth: 612, pixelHeight: 792 }),
            ]);
            assert.equal(r1.ok, true);
            assert.equal(r2.ok, true);
            assert.match(r1.text, /section 1/);
            assert.match(r2.text, /section 2/);
        } finally {
            await session.close();
        }

        // 2. Startup failure fails soft without throwing
        const badInitWorker = path.join(tmpDir, 'bad-init.mjs');
        await fs.writeFile(badInitWorker, `console.log(JSON.stringify({ ready: false, error: 'rapidocr_bundled_models_missing' })); process.exit(1);`);
        const failSession = createRapidOcrSession({
            pythonExecutable: process.execPath,
            workerScript: badInitWorker,
            isolate: false,
        });
        try {
            const r = await failSession.recognize(Buffer.from('fake'), 1, { pageWidth: 612, pageHeight: 792, pixelWidth: 612, pixelHeight: 792 });
            assert.equal(r.ok, false);
            assert.match(r.reason, /rapidocr_bundled_models_missing/);
        } finally {
            await failSession.close();
        }

        // 3. Timeout kills stalled worker and returns ok: false
        const hangWorker = path.join(tmpDir, 'hang-worker.mjs');
        await fs.writeFile(hangWorker, `
import readline from 'node:readline';
console.log(JSON.stringify({ ready: true }));
readline.createInterface({ input: process.stdin }).on('line', () => {});
`);
        const hangSession = createRapidOcrSession({
            pythonExecutable: process.execPath,
            workerScript: hangWorker,
            isolate: false,
        });
        try {
            const r = await hangSession.recognize(
                Buffer.from('fake'),
                1,
                { pageWidth: 612, pageHeight: 792, pixelWidth: 612, pixelHeight: 792 },
                Date.now() + 700,
            );
            assert.equal(r.ok, false);
            assert.match(r.reason, /timed out/i);
        } finally {
            await hangSession.close();
        }
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
});

test('doctor reports RapidOCR unavailability cleanly without leaking local paths', async () => {
    clearRapidOcrProbeCache();
    const fakePath = path.join(os.tmpdir(), 'nonexistent-secret-venv-dir', 'python-missing');
    assert.equal(detectRapidOcr(fakePath), false);
    const report = await runDoctor({
        cacheMode: 'none',
        allowRoots: [process.cwd()],
        ocrEngine: 'rapidocr',
        rapidocrPython: fakePath,
    });
    const ocrCheck = report.checks.find(c => c.name === 'ocr');
    assert.equal(ocrCheck.status, 'warn');
    assert.match(ocrCheck.detail, /RapidOCR offline ONNX runtime unavailable/);
    assert.ok(!ocrCheck.detail.includes('nonexistent-secret-venv-dir'), 'doctor must not leak local executable paths');
});

test('extractRasterRuleVectors and extractRapidOcrTables reconstruct scanned booktabs and lattice tables while rejecting dark banners', () => {
    // 1. Synthetic scanned booktabs (3 horizontal rules, zero vertical rules) + prose above & below
    const canvas = createCanvas(600, 400);
    const ctx = fillCanvasWhite(canvas);
    ctx.fillStyle = '#555555'; // medium-gray rules (missed by strict black-only thresholds)
    ctx.fillRect(60, 100, 480, 2); // top rule
    ctx.fillRect(60, 132, 480, 2); // header midrule
    ctx.fillRect(60, 230, 480, 2); // bottom rule
    // Solid dark banner at bottom must NOT emit horizontal rules
    ctx.fillStyle = '#111111';
    ctx.fillRect(60, 310, 480, 50);

    const geometry = { pageWidth: 600, pageHeight: 400 };
    const vectors = extractRasterRuleVectors(canvas, geometry);
    const hRules = vectors.filter(v => Math.abs(v[1] - v[3]) < 1);
    assert.equal(hRules.length, 3, `Expected exactly 3 horizontal booktabs rules (ignoring dark banner), got ${hRules.length}`);

    const rawLines = [
        { text: 'Quarterly Revenue Summary Overview', confidence: 0.98, bbox: [60, 40, 360, 58] },
        { text: 'Segment', confidence: 0.97, bbox: [70, 108, 150, 124] },
        { text: 'FY2023', confidence: 0.96, bbox: [280, 108, 340, 124] },
        { text: 'FY2024', confidence: 0.97, bbox: [430, 108, 490, 124] },
        { text: 'Cloud', confidence: 0.97, bbox: [70, 146, 140, 162] },
        { text: '1,240', confidence: 0.96, bbox: [280, 146, 335, 162] },
        { text: '1,580', confidence: 0.84, bbox: [430, 146, 485, 162] }, // < 0.90 numeric confidence -> lowConfidence
        { text: 'Services', confidence: 0.96, bbox: [70, 184, 155, 200] },
        { text: '890', confidence: 0.95, bbox: [280, 184, 325, 200] },
        { text: '940', confidence: 0.95, bbox: [430, 184, 475, 200] },
        { text: 'All figures reported in millions of dollars.', confidence: 0.97, bbox: [60, 255, 380, 273] },
    ];
    const baseOcr = buildRapidOcrResult(rawLines, 1, geometry);
    assert.equal(baseOcr.ok, true);
    const withTables = extractRapidOcrTables(canvas, geometry, baseOcr, 1);
    assert.equal(withTables.tables.length, 1);
    assert.equal(withTables.tables[0].rows.length, 3);
    assert.equal(withTables.tables[0].rows[0].length, 3);
    assert.deepEqual(withTables.tables[0].rows[0], ['Segment', 'FY2023', 'FY2024']);
    assert.deepEqual(withTables.tables[0].rows[1], ['Cloud', '1,240', '1,580']);
    assert.deepEqual(withTables.tables[0].rows[2], ['Services', '890', '940']);
    assert.equal(withTables.tables[0].lowConfidence, true, 'Low-confidence numeric cell must flag lowConfidence');
    // Surrounding prose blocks must be preserved without duplication of table cells
    const proseText = withTables.blocks.map(b => b.text).join('\n');
    assert.match(proseText, /Quarterly Revenue Summary Overview/);
    assert.match(proseText, /All figures reported in millions/);
    assert.ok(!proseText.includes('1,580'), 'Table cell text should not duplicate in prose blocks');
});

test('end-to-end RapidOCR extracts scanned PDF and produces zero hallucinations on negative controls', {
    skip: process.env.PDF_DECOMPILER_TEST_RAPIDOCR !== '1' ? 'Set PDF_DECOMPILER_TEST_RAPIDOCR=1 and PDF_DECOMPILER_RAPIDOCR_PYTHON to run live RapidOCR tests' : false,
}, async t => {
    clearRapidOcrProbeCache();
    assert.equal(detectRapidOcr(), true, 'RapidOCR Python runtime with bundled ONNX models must be available');
    const fixtureRoot = path.resolve('test/fixtures/generated');
    const { config } = await temporaryConfig(t, {
        allowRoots: [fixtureRoot],
        cacheMode: 'none',
        ocrPolicy: 'auto',
        ocrEngine: 'rapidocr',
        ocrThreads: 2,
    });
    const manager = await new DocumentManager(config).init();
    try {
        // 1. Full-page scanned PDF must succeed via RapidOCR with cited blocks
        const scanned = await manager.open({ source: path.join(fixtureRoot, 'scan-readable.pdf') });
        const docInfo = await manager.documentInfo({ ...scanned });
        assert.equal(docInfo.pages[0].extractionMode, 'ocr');
        const pages = await manager.getPages({ ...scanned, pages: [{ start: 1, end: 1 }] });
        const text = pages.elements.filter(e => e.type === 'block').map(e => e.text).join('\n');
        assert.ok(text.length >= 20, `Expected non-empty RapidOCR text, got: ${JSON.stringify(text)}`);
        assert.ok(pages.elements.every(e => !e.bbox || (e.bbox.width > 0 && e.bbox.height > 0)));

        // 2. Embedded image-region OCR inside a native page must work via RapidOCR
        const imgOcr = await manager.open({ source: path.join(fixtureRoot, 'image-ocr.pdf') });
        const imgPages = await manager.getPages({ ...imgOcr, pages: [{ start: 1, end: 1 }] });
        const ocrBlocks = imgPages.elements.filter(e => e.type === 'block' && e.textSource === 'ocr');
        assert.ok(ocrBlocks.length >= 1, 'Expected at least one image-region RapidOCR block');

        // 3. Negative controls: blank, photograph, vector-only, and unreadable scan must produce zero hallucinated OCR blocks
        for (const name of ['blank.pdf', 'raster-photograph.pdf', 'vector-diagram.pdf', 'scan-unreadable.pdf']) {
            const opened = await manager.open({ source: path.join(fixtureRoot, name) });
            const res = await manager.getPages({ ...opened, pages: [{ start: 1, end: 1 }] });
            const blocks = res.elements.filter(e => e.type === 'block');
            assert.equal(blocks.length, 0, `${name} must not hallucinate OCR blocks`);
        }
    } finally {
        await manager.close();
    }
});
