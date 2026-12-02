import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createCanvas } from '../src/pdf/canvas.mjs';
import { createOnnxOcrSession, detectOnnxOcr, hasOnnxRuntimeNode } from '../src/extract/ocr-onnx-node.mjs';
import { resolveOnnxOcrModels } from '../src/extract/ocr-models.mjs';

const LOCAL_MODEL_DIR = process.env.PDF_DECOMPILER_ONNX_OCR_DIR
    || path.resolve('artifacts/ocr-eval-v1/.venv/Lib/site-packages/rapidocr/models');

test('ONNX model resolver handles missing directories gracefully', async () => {
    const missing = await resolveOnnxOcrModels(path.resolve('nonexistent-model-dir-v4'));
    assert.equal(missing.available, false);
    assert.equal(missing.detPath, null);
    assert.equal(missing.recPath, null);
});

test('pure-Node onnxruntime-node PP-OCR recognizes scanned text and rejects blank negative controls without Python', {
    skip: process.env.PDF_DECOMPILER_TEST_ONNX_OCR !== '1',
}, async t => {
    assert.equal(hasOnnxRuntimeNode(), true);
    const available = await detectOnnxOcr(LOCAL_MODEL_DIR);
    assert.equal(available, true, `Expected PP-OCR ONNX models in ${LOCAL_MODEL_DIR}`);

    const session = await createOnnxOcrSession({ modelDir: LOCAL_MODEL_DIR, threads: 2 });
    t.after(() => session.close());

    // Positive control: rendered financial statement text
    const canvas = createCanvas(900, 260);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 900, 260);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText('Acme Corp FY2025 Revenue', 40, 90);
    ctx.font = '28px sans-serif';
    ctx.fillText('Total Revenue: $42.5 million', 40, 165);

    const positive = await session.recognizeCanvas(canvas);
    assert.equal(positive.engine, 'onnx');
    assert.ok(positive.lines.length >= 2, `Expected >=2 OCR lines, got ${positive.lines.length}`);
    assert.match(positive.text, /Acme/i);
    assert.match(positive.text, /42\.5/);
    assert.ok(positive.confidence > 0.7, `Expected confidence > 0.7, got ${positive.confidence}`);

    // Negative control: blank white page -> 0 lines
    const blank = createCanvas(600, 400);
    const bctx = blank.getContext('2d');
    bctx.fillStyle = '#ffffff';
    bctx.fillRect(0, 0, 600, 400);
    const negative = await session.recognizeCanvas(blank);
    assert.equal(negative.lines.length, 0);
    assert.equal(negative.text, '');
});
