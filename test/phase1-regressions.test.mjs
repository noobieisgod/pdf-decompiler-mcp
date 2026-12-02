import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { stableJson } from '../src/core/crypto.mjs';
import { buildCanonicalModel } from '../src/model/canonical.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { selectTable } from '../src/runtime/table-selection.mjs';
import { fetchRemotePdf, resolveLocalPdf } from '../src/security/source.mjs';
import { rawDocument, temporaryConfig } from './helpers.mjs';

test('Phase 1: pdf_open({}) rejects cleanly with invalid_arguments instead of TypeError', async t => {
    const { config } = await temporaryConfig(t, { cacheMode: 'none' });
    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    await assert.rejects(() => manager.open({}), { code: 'invalid_arguments' });
});

test('Phase 1: includeElementTypes filters all element types, not only figures', async t => {
    const { config } = await temporaryConfig(t, { cacheMode: 'none' });
    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    const raw = rawDocument(1);
    raw.pages[0].tables = [{
        data: [['Metric', 'FY24'], ['Revenue', '100']],
        bbox: { x: 40, y: 200, width: 300, height: 60 },
    }];
    const model = buildCanonicalModel(Buffer.from('%PDF-1.4\n%%EOF\n'), raw, config, 'dep');
    await manager.activate(model, Buffer.from('%PDF-1.4\n%%EOF\n'));
    const res = await manager.getPages({
        documentId: model.documentId,
        extractionFingerprint: model.extractionFingerprint,
        pages: [1],
        includeElementTypes: ['table'],
    });
    assert.ok(res.elements.length >= 1);
    assert.ok(res.elements.every(el => el.type === 'table'), `expected only tables, got: ${res.elements.map(e => e.type).join(',')}`);
});

test('Phase 1: hex IPv4-mapped IPv6 and zone IDs are blocked and missing allowRoot does not break valid roots', async t => {
    const { config, root } = await temporaryConfig(t, { cacheMode: 'none' });
    await assert.rejects(
        () => fetchRemotePdf('https://example.com/a.pdf', config, { lookup: async () => [{ address: '::ffff:7f00:1', family: 6 }] }),
        { code: 'url_denied' },
    );
    await assert.rejects(
        () => fetchRemotePdf('https://example.com/a.pdf', config, { lookup: async () => [{ address: 'fe80::1%eth0', family: 6 }] }),
        { code: 'url_denied' },
    );
    const pdfPath = path.join(root, 'valid.pdf');
    await fs.writeFile(pdfPath, '%PDF-1.4\n%%EOF\n');
    const mixedConfig = { ...config, allowRoots: [path.join(root, 'does-not-exist-root'), root] };
    const resolved = await resolveLocalPdf(pdfPath, mixedConfig);
    assert.equal(resolved.size, Buffer.byteLength('%PDF-1.4\n%%EOF\n'));
});

test('Phase 1: renderPage hits persistent disk cache across DocumentManager restarts without mutating cached budget', async t => {
    const { config, root } = await temporaryConfig(t, { cacheMode: 'persistent' });
    const fixture = path.join(root, 'text.pdf');
    await fs.copyFile(path.resolve('test/fixtures/generated/text.pdf'), fixture);
    const manager1 = await new DocumentManager(config).init();
    let ref;
    let firstSha;
    try {
        const opened = await manager1.open({ source: fixture, ocrPolicy: 'off' });
        ref = { documentId: opened.documentId, extractionFingerprint: opened.extractionFingerprint };
        const rendered = await manager1.renderPage({ ...ref, page: 1, format: 'png', maxDimension: 512 });
        firstSha = rendered.sha256;
        rendered.budget.usage.responseBytes = 999_999;
        const again = await manager1.renderPage({ ...ref, page: 1, format: 'png', maxDimension: 512 });
        assert.notEqual(again.budget.usage.responseBytes, 999_999);
    } finally {
        await manager1.close();
    }
    const manager2 = await new DocumentManager(config).init();
    try {
        const opened2 = await manager2.open({ source: fixture, ocrPolicy: 'off' });
        assert.equal(opened2.cacheHit, true);
        const cachedRender = await manager2.renderPage({ ...ref, page: 1, format: 'png', maxDimension: 512 });
        assert.equal(cachedRender.sha256, firstSha);
    } finally {
        await manager2.close();
    }
});

test('Phase 1: insertionHint orders figures above a block before that block', async t => {
    const { config } = await temporaryConfig(t, { cacheMode: 'none' });
    const raw = rawDocument(1);
    raw.pages[0].textBlocks = [{
        text: 'Paragraph below figure',
        x: 40,
        yTop: 400,
        maxFontSize: 12,
        bbox: { x: 40, y: 400, width: 300, height: 20 },
    }];
    raw.pages[0].images = [{
        id: 'fig-above',
        mimeType: 'image/png',
        width: 100,
        height: 100,
        data: Buffer.from('png').toString('base64'),
        bbox: { x: 40, y: 100, width: 100, height: 100 },
    }];
    const model = buildCanonicalModel(Buffer.from('%PDF-1.4\n%%EOF\n'), raw, config, 'dep');
    const figure = model.elements.find(el => el.type === 'figure');
    const block = model.elements.find(el => el.type === 'block');
    assert.ok(figure && block);
    assert.ok(figure.readingOrder < block.readingOrder, `figure (${figure.readingOrder}) should precede block below it (${block.readingOrder})`);
});

test('Phase 1: selectTable scales linearly on large 250-row tables and stableJson omits undefined keys', () => {
    const rows = [['Col A', 'Col B', 'Col C'], ...Array.from({ length: 249 }, (_, i) => [`Row ${i + 1}`, `${i * 10}`, `${i * 20}`])];
    const cells = rows.flatMap((row, r) => row.map((text, c) => ({
        id: `c-${r}-${c}`,
        row: r + 1,
        column: c + 1,
        rowSpan: 1,
        columnSpan: 1,
        text,
        bbox: { x: c * 80, y: r * 14, width: 70, height: 12 },
    })));
    const table = { id: 'table:1:1', type: 'table', page: 1, headerRows: 1, totalRows: 250, totalColumns: 3, rows, cells, text: '' };
    const start = performance.now();
    const res = selectTable(table, {}, { responseBytes: 500_000, estimatedTokens: 32_000 }, 0, { tableDetail: 'full' });
    const elapsedMs = performance.now() - start;
    assert.ok(res.selectedRows.length > 50);
    assert.ok(elapsedMs < 250, `selectTable took ${elapsedMs.toFixed(1)}ms on 250 rows`);
    assert.equal(stableJson({ b: 1, a: undefined, c: [1, undefined, 2] }), '{"b":1,"c":[1,null,2]}');
});
