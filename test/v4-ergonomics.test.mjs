import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { CacheManager } from '../src/cache/cache-manager.mjs';
import { buildCanonicalModel } from '../src/model/canonical.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { buildBm25, searchBm25 } from '../src/search/bm25.mjs';
import { buildSemanticIndex, reciprocalRankFusion } from '../src/search/semantic.mjs';
import { createServer } from '../src/server/create-server.mjs';
import { buildSyntheticPdf } from './fixtures/generate-fixtures.mjs';
import { rawDocument, temporaryConfig } from './helpers.mjs';

test('v4 one-shot source calls, handle reuse, pdf_close({ sourceId }), and detail:compact save tokens', async t => {
    const { root, config } = await temporaryConfig(null, { cacheMode: 'none' });
    const source = path.join(root, 'oneshot.pdf');
    await fs.writeFile(source, buildSyntheticPdf({
        pages: [
            'Executive Summary: Revenue reached $42.5 million in FY2025 across all operating segments.',
            'Appendix details and methodology notes for quarterly reconciliation.',
        ],
    }));
    const manager = await new DocumentManager(config).init();
    const server = createServer(manager);
    const client = new Client({ name: 'v4-ergonomics', version: '4.0.0' });
    t.after(async () => {
        await client.close();
        await server.close();
        await manager.close();
        await fs.rm(root, { recursive: true, force: true });
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);

    // One-shot pdf_search without prior pdf_open; defaults to compact citations in v4.0
    const search = await client.callTool({ name: 'pdf_search', arguments: { source, query: 'Revenue' } });
    assert.equal(search.isError, undefined);
    assert.equal(search.structuredContent.schemaVersion, '4.0.0');
    assert.equal(search.structuredContent.data.citationDetail, 'compact');
    assert.ok(search.structuredContent.documentId);
    assert.ok(search.structuredContent.extractionFingerprint);

    // One-shot pdf_get_pages with detail: 'compact' vs 'full'
    const fullPages = await client.callTool({ name: 'pdf_get_pages', arguments: { source, pages: [1], detail: 'full' } });
    const compactPages = await client.callTool({ name: 'pdf_get_pages', arguments: { source, pages: [1], detail: 'compact' } });
    assert.equal(compactPages.isError, undefined);
    assert.equal(compactPages.structuredContent.data.detail, 'compact');
    assert.ok(Buffer.byteLength(JSON.stringify(compactPages.structuredContent.data.elements))
        < Buffer.byteLength(JSON.stringify(fullPages.structuredContent.data.elements)));

    // One-shot pdf_document_info & pdf_render_page
    const info = await client.callTool({ name: 'pdf_document_info', arguments: { source } });
    assert.equal(info.isError, undefined);
    assert.equal(info.structuredContent.data.activeSources.length, 1);
    const sourceId = info.structuredContent.data.activeSources[0].sourceId;

    // Close by sourceId alone (without documentId/extractionFingerprint)
    const closed = await client.callTool({ name: 'pdf_close', arguments: { sourceId } });
    assert.equal(closed.isError, undefined);
    assert.equal(closed.structuredContent.data.closed, true);
    assert.equal(closed.structuredContent.data.sourceId, sourceId);
});

test('pdf_search_folder searches multiple PDFs in an allowed directory and denies outside roots', async t => {
    const { root, config } = await temporaryConfig(null, { cacheMode: 'none' });
    const folder = path.join(root, 'corpus');
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'alpha.pdf'), buildSyntheticPdf({ pages: ['Alpha division reported quantum battery sales of 120 units.'] }));
    await fs.writeFile(path.join(folder, 'beta.pdf'), buildSyntheticPdf({ pages: ['Beta division reported solar inverter sales of 340 units.'] }));
    const manager = await new DocumentManager(config).init();
    const server = createServer(manager);
    const client = new Client({ name: 'folder-test', version: '4.0.0' });
    t.after(async () => {
        await client.close();
        await server.close();
        await manager.close();
        await fs.rm(root, { recursive: true, force: true });
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);

    const found = await client.callTool({ name: 'pdf_search_folder', arguments: { folder, query: 'quantum battery' } });
    assert.equal(found.isError, undefined);
    assert.equal(found.structuredContent.data.searchedFiles.length, 2);
    assert.equal(found.structuredContent.data.results.length, 1);
    assert.ok(found.structuredContent.data.results[0].citation.documentId);

    const denied = await client.callTool({ name: 'pdf_search_folder', arguments: { folder: path.dirname(root), query: 'quantum' } });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent.data.error.code, 'path_denied');
});

test('BM25 recursively indexes nested outline.items and RRF deduplicates grouped element hits', () => {
    const raw = {
        ...rawDocument(1),
        outline: [{ title: 'Part 1', page: 1, items: [{ title: 'Nested Financial Appendix', page: 1 }] }],
    };
    const model = buildCanonicalModel(Buffer.from('%PDF-nested'), raw, { extractorVersion: '4.0.0', maxPages: 100, ocrPolicy: 'off' }, 'deps');
    const index = buildBm25(model);
    const hits = searchBm25(index, 'Nested Financial Appendix');
    assert.ok(hits.length > 0);
    assert.equal(hits[0].type, 'outline');

    const fused = reciprocalRankFusion([
        [{ id: 'block:1:1', page: 1, readingOrder: 0, score: 5, contributingElementIds: ['block:1:1', 'block:1:2'], citation: { elementId: 'block:1:1' } }],
        [{ id: 'block:1:2', page: 1, readingOrder: 1, score: 0.9, contributingElementIds: ['block:1:2'], citation: { elementId: 'block:1:2' } }],
    ]);
    assert.equal(fused.length, 1);
    assert.deepEqual(fused[0].contributingElementIds.sort(), ['block:1:1', 'block:1:2']);
});

test('semantic index persists as packed binary Float32Array (semantic.bin) and round-trips cleanly', async t => {
    const { root, config } = await temporaryConfig(null, { cacheMode: 'persistent' });
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const cache = await new CacheManager(config).init();
    const pdfBytes = Buffer.from('%PDF-semantic-bin');
    const model = buildCanonicalModel(pdfBytes, rawDocument(1), { extractorVersion: '4.0.0', maxPages: 100, ocrPolicy: 'off' }, 'deps');
    await cache.saveGeneration(model, pdfBytes);
    const semantic = await buildSemanticIndex(model, async texts => texts.map((_, i) => [i + 0.5, 0.25, 0.75]));
    await cache.saveSemanticIndex(model.documentId, model.extractionFingerprint, semantic);
    const loaded = await cache.loadSemanticIndex(model.documentId, model.extractionFingerprint);
    assert.equal(loaded.version, 2);
    assert.equal(loaded.documents.length, semantic.documents.length);
    assert.ok(loaded.documents[0].embedding instanceof Float32Array);
    assert.equal(loaded.documents[0].embedding[0], semantic.documents[0].embedding[0]);
});
