import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCanonicalModel } from '../src/model/canonical.mjs';
import { MODEL, buildSemanticIndex, reciprocalRankFusion, searchSemantic } from '../src/search/semantic.mjs';
import { rawDocument } from './helpers.mjs';

const config = { extractorVersion: '3.0.0', maxPages: 5000, ocrPolicy: 'auto' };
const model = buildCanonicalModel(Buffer.from('%PDF-semantic'), rawDocument(), config, 'deps');
const embedder = async texts => texts.map(text => text.includes('page 1') ? [1, 0] : text.includes('page 2') ? [0, 1] : [1, 0]);

test('semantic ranking and reciprocal-rank fusion are deterministic with an injected offline embedder', async () => {
    const index = await buildSemanticIndex(model, embedder);
    const result = await searchSemantic(index, 'page 1', embedder);
    assert.equal(result[0].page, 1);
    assert.deepEqual(reciprocalRankFusion([result, [...result].reverse()], 60), reciprocalRankFusion([result, [...result].reverse()], 60));
    assert.equal(MODEL.dtype, 'fp32');
    assert.equal(MODEL.dimension, 384);
    assert.equal(MODEL.revision.length, 40);
    assert.ok(!Object.keys(MODEL.files).some(name => /q8/i.test(name)));
    assert.equal(Object.values(MODEL.files).reduce((sum, file) => sum + file.bytes, 0), MODEL.expectedBytes);
});

test('semantic indexing bounds FP32 batches and preserves source order and ranking', async () => {
    const elements = Array.from({ length: 71 }, (_, id) => ({ id: String(id), page: id + 1, text: `element ${id}` }));
    const reference = async texts => texts.map(text => [Number(text.split(' ')[1]), 1]);
    const calls = [];
    const index = await buildSemanticIndex({ elements }, async texts => {
        calls.push(texts.length);
        return reference(texts);
    });
    assert.deepEqual(calls, [32, 32, 7]);
    assert.deepEqual(index.documents.map(element => element.id), elements.map(element => element.id));
    const embeddings = await reference(elements.map(element => element.text));
    const unbatched = { ...index, documents: index.documents.map((element, i) => ({ ...element, embedding: embeddings[i] })) };
    assert.deepEqual(index, unbatched);
    assert.deepEqual(await searchSemantic(index, 'element 42', reference), await searchSemantic(unbatched, 'element 42', reference));
    assert.deepEqual((await buildSemanticIndex({ elements: [] }, () => assert.fail('Embedded an empty index'))).documents, []);
    await assert.rejects(buildSemanticIndex({ elements }, async () => []), /embedding count/);
});
