import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { loadConfig } from '../src/config/runtime.mjs';
import { extractPageContent } from '../src/extract/document.mjs';
import { anchorLinkAnnotations } from '../src/extract/links.mjs';
import { processOnePage } from '../src/extract/page-processor.mjs';
import { buildPageProfile, decidePageRouting, hasUnmappedFontEncoding } from '../src/extract/router.mjs';
import { detectTables } from '../src/extract/tables.mjs';
import { buildTextBlocks, findCaptionForImage } from '../src/extract/text.mjs';
import { extractVectorTables, VECTOR_TABLE_LIMITS } from '../src/extract/vector-table.mjs';
import { mergeCanonicalModels } from '../src/model/canonical.mjs';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { buildTableContext, findMatchingTableRowIndexes } from '../src/runtime/table-context.mjs';
import { FigureElementSchema, LinkElementSchema, ParserErrorCodeSchema } from '../src/server/schemas.mjs';
import { buildBandedTablePdf, buildCjkPdf, buildRightAlignedTablePdf, buildSyntheticPdf, buildVectorChartPdf } from './fixtures/generate-fixtures.mjs';
import { temporaryConfig } from './helpers.mjs';

const fixtureRoot = path.resolve('test/fixtures/generated');

test('bundled character maps decode Chinese and Japanese composite-font text offline', async () => {
    const result = await extractPageContent(buildCjkPdf(), undefined, 1200, { ocrPolicy: 'off' });
    assert.match(result.pages[0].text, /先進製程與資訊安全/u);
    assert.match(result.pages[1].text, /半導体輸出規制/u);
    assert.ok(result.pages.every(page => page.textBlocks.some(block => block.bbox?.width > 0)));
});

test('vertical Japanese columns read top to bottom and right to left with cited geometry', async t => {
    const { root, config } = await temporaryConfig(t, { ocrPolicy: 'off' });
    const source = path.join(root, 'vertical-japanese.pdf');
    const bytes = buildCjkPdf({ vertical: true });
    await fs.writeFile(source, bytes);
    const raw = await extractPageContent(bytes, undefined, 1200, { ocrPolicy: 'off' });
    assert.equal(raw.pages[0].text, '右から読む日本語\n縦書きの文章');

    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    const { documentId, extractionFingerprint } = await manager.open({ source });
    const reference = { documentId, extractionFingerprint };
    const result = await manager.getPages({ ...reference, mode: 'text' });
    assert.deepEqual(result.elements.map(element => element.text), ['右から読む日本語', '縦書きの文章']);
    const [right, left] = result.elements;
    assert.ok(right.bbox.x > left.bbox.x && right.bbox.height > right.bbox.width);
    assert.deepEqual(right.citation.bbox, right.bbox);
    const search = await manager.search({ ...reference, query: '読む日本', strategy: 'phrase' });
    assert.equal(search.results[0].citation.elementId, right.id);
});

test('reusing the header pass produces the same extraction as loading each page again', async () => {
    const bytes = buildSyntheticPdf({ pages: ['First body', 'Second body'], link: true });
    const options = { ocrPolicy: 'off' };
    const reused = await extractPageContent(bytes, undefined, 1200, options);
    const reloaded = await extractPageContent(bytes, undefined, 1200, { ...options, maxDecompressedBytes: 12_000 });
    assert.equal(reused.pages.length, 2);
    assert.deepEqual(reused, reloaded);
});

async function managerFor(t) {
    const manager = await new DocumentManager(loadConfig({ cacheMode: 'none', allowRoots: [fixtureRoot], ocrPolicy: 'off', extractionTimeoutMs: 50_000 })).init();
    t.after(() => manager.close());
    return manager;
}

async function modelFor(manager, name) {
    const opened = await manager.open({ source: path.join(fixtureRoot, name), ocrPolicy: 'off' });
    const state = await manager.requireState(opened.documentId, opened.extractionFingerprint);
    return { opened, state, model: state.model };
}

test('text retrieval distinguishes an OCR-disabled scan from a blank page', async t => {
    const manager = await managerFor(t);
    const scan = await modelFor(manager, 'scan-readable.pdf');
    const scanned = await manager.getPages({ ...scan.opened, pages: [1], mode: 'text', outputFormat: 'markdown' });
    assert.equal(scanned.markdown, '');
    assert.deepEqual(scanned.warnings, [{
        code: 'page_warning',
        message: 'No native text was extracted from this image-only page. OCR is disabled by policy. Use pdf_render_page to inspect the page visually.',
        page: 1,
    }]);
    const scanSearch = await manager.search({ ...scan.opened, query: 'missing words', strategy: 'phrase' });
    assert.deepEqual(scanSearch.textCoverage, { unprocessedPages: 0, uncertainPages: 1 });
    assert.ok(scanSearch.warnings.some(warning => warning.code === 'search_text_coverage_incomplete'));
    const blank = await modelFor(manager, 'blank.pdf');
    const empty = await manager.getPages({ ...blank.opened, pages: [1], mode: 'text', outputFormat: 'markdown' });
    assert.equal(empty.markdown, '');
    assert.deepEqual(empty.warnings, [{ code: 'page_warning', message: 'Blank page', page: 1 }]);
    const blankSearch = await manager.search({ ...blank.opened, query: 'missing words', strategy: 'phrase' });
    assert.deepEqual(blankSearch.textCoverage, { unprocessedPages: 0, uncertainPages: 0 });
    assert.deepEqual(blankSearch.warnings, []);
});

function assertValidBbox(bbox, page) {
    assert.ok(bbox);
    assert.ok(bbox.width > 0 && bbox.height > 0);
    assert.ok(bbox.x >= 0 && bbox.y >= 0);
    assert.ok(bbox.x + bbox.width <= page.width + 0.001);
    assert.ok(bbox.y + bbox.height <= page.height + 0.001);
}

test('real extraction preserves text and rotated displayed-page geometry', async t => {
    const manager = await managerFor(t);
    for (const name of ['text-layout.pdf', 'rotated.pdf']) {
        const { opened, state, model } = await modelFor(manager, name);
        for (const block of model.elements.filter(element => element.type === 'block')) {
            const page = state.indexes.pages.get(block.page);
            assertValidBbox(block.bbox, page);
            assert.deepEqual(block.citation.bbox, block.bbox);
        }
        if (name === 'rotated.pdf') assert.deepEqual(model.pages.map(page => page.rotation), [90, 270]);
        await manager.closeDocument(opened);
    }
});

test('real links retain typed text, geometry, and structured destinations', async t => {
    const manager = await managerFor(t);
    const { opened, state, model } = await modelFor(manager, 'links.pdf');
    const links = model.elements.filter(element => element.type === 'link');
    assert.equal(links.length, 4);
    assert.ok(links.every(link => link.text === null || typeof link.text === 'string'));
    assert.ok(links.every(link => LinkElementSchema.safeParse(link).success));
    assert.equal(links.find(link => link.destination?.kind === 'named').destination.name, 'ChapterTwo');
    const explicit = links.find(link => link.destination?.kind === 'explicit').destination;
    assert.equal(explicit.page, 2);
    assert.ok(Number.isFinite(explicit.x) && Number.isFinite(explicit.y));
    assert.ok(links.some(link => link.url && link.text === null));
    links.forEach(link => assertValidBbox(link.bbox, state.indexes.pages.get(link.page)));
    await manager.closeDocument(opened);
});

test('geometry fallback anchors are bounded, deterministic, and exclude unrelated spans', () => {
    const spans = [
        { str: 'First', bbox: { x: 10, y: 10, width: 30, height: 10 }, x: 10, yTop: 10, w: 30, h: 10 },
        { str: 'anchor', bbox: { x: 44, y: 10, width: 40, height: 10 }, x: 44, yTop: 10, w: 40, h: 10 },
        { str: 'Unrelated', bbox: { x: 200, y: 10, width: 60, height: 10 }, x: 200, yTop: 10, w: 60, h: 10 },
    ];
    const result = anchorLinkAnnotations(spans, [{ bbox: { x: 9, y: 9, width: 80, height: 12 }, url: 'https://example.com', destination: null, sourceId: 'one', subtype: 'Link', sourceIndex: 0 }]);
    assert.equal(result.links[0].text, 'First anchor');
    assert.ok(!result.links[0].text.includes('Unrelated'));
});

test('real adjacent, overlapping, and multiline links retain bounded visible anchors', async t => {
    const manager = await managerFor(t);
    const { opened, model } = await modelFor(manager, 'links-overlap.pdf');
    const links = model.elements.filter(element => element.type === 'link');
    assert.deepEqual(links.slice(0, 2).map(link => link.text), ['Adjacent one', 'Adjacent two']);
    assert.equal(links.find(link => link.url.endsWith('/multiline')).text, 'Multiline anchor first Multiline anchor second');
    const large = links.find(link => link.url.endsWith('/large'));
    assert.ok(!large.text.includes('Nearby unrelated text'));
    assert.ok(links.every(link => LinkElementSchema.safeParse(link).success));
    await manager.closeDocument(opened);
});

test('real annotations preserve subtype, contents, metadata, and geometry', async t => {
    const manager = await managerFor(t);
    const { opened, state, model } = await modelFor(manager, 'annotations.pdf');
    const annotations = model.elements.filter(element => element.type === 'annotation');
    assert.ok(annotations.length >= 4);
    assert.ok(new Set(annotations.map(value => value.subtype)).has('Highlight'));
    assert.ok(new Set(annotations.map(value => value.subtype)).has('FreeText'));
    assert.ok(annotations.some(value => value.text === 'Review note' && value.author === 'Alice'));
    assert.ok(annotations.some(value => value.modifiedAt?.startsWith('2025-01-03')));
    assert.ok(annotations.some(value => value.text === 'Reply note' && value.replyToSourceId));
    annotations.forEach(annotation => assertValidBbox(annotation.bbox, state.indexes.pages.get(annotation.page)));
    await manager.closeDocument(opened);
});

test('spatial tables are detected end to end and negative controls remain text', async t => {
    const manager = await managerFor(t);
    for (const name of ['tables-bordered.pdf', 'tables-borderless.pdf']) {
        const { opened, state, model } = await modelFor(manager, name);
        const table = model.elements.find(element => element.type === 'table');
        assert.ok(table);
        assert.equal(table.cells.length, 9);
        assert.ok(table.cells.every(cell => cell.bbox));
        assertValidBbox(table.bbox, state.indexes.pages.get(1));
        await manager.closeDocument(opened);
    }
    const negative = await modelFor(manager, 'table-negative-controls.pdf');
    assert.equal(negative.model.elements.some(element => element.type === 'table'), false);
    await manager.closeDocument(negative.opened);
});

test('raster and vector pages produce figures while clipping-only pages remain blank', async t => {
    const manager = await managerFor(t);
    for (const [name, visualType] of [['raster-photograph.pdf', 'raster'], ['vector-diagram.pdf', 'vector']]) {
        const { opened, state, model } = await modelFor(manager, name);
        assert.equal(model.pages[0].visualType, visualType);
        const figure = model.elements.find(element => element.type === 'figure');
        assert.ok(figure);
        assertValidBbox(figure.bbox, state.indexes.pages.get(1));
        const resource = await manager.readResource(figure.asset.uri);
        assert.ok(resource.blob);
        await manager.closeDocument(opened);
    }
    const clipping = await modelFor(manager, 'vector-clipping.pdf');
    assert.equal(clipping.model.pages[0].contentClass, 'blank');
    assert.equal(clipping.model.elements.length, 0);
    await manager.closeDocument(clipping.opened);
});

test('vector approximation remains bounded and mixed content survives uncertain analysis', async t => {
    const manager = await managerFor(t);
    const transformed = await modelFor(manager, 'vector-transformed.pdf');
    assert.equal(transformed.model.pages[0].visualType, 'vector');
    assert.equal(transformed.model.pages[0].visualSignals.vectorCoverage.precision, 'approximate');
    await manager.closeDocument(transformed.opened);

    const uncertain = await modelFor(manager, 'vector-unsupported.pdf');
    assert.equal(uncertain.model.pages[0].visualType, 'unknown');
    assert.equal(uncertain.model.pages[0].visualSignals.vectorCoverage.precision, 'unknown');
    assert.ok(uncertain.model.pages[0].warnings.some(warning => warning.code === 'visual_unknown'));
    assert.ok(uncertain.model.elements.some(element => element.type === 'figure' && element.figureKind === 'page_visual'));
    await manager.closeDocument(uncertain.opened);

    for (const [name, expected] of [['mixed-text-vector.pdf', 'block'], ['mixed-raster-vector.pdf', 'figure'], ['mixed-text-raster.pdf', 'figure']]) {
        const sample = await modelFor(manager, name);
        assert.ok(sample.model.elements.some(element => element.type === expected));
        await manager.closeDocument(sample.opened);
    }
});

test('vector chart and fraction evidence is cropped lazily while native text and tables stay searchable', async t => {
    const { root, config } = await temporaryConfig(t, { ocrPolicy: 'off' });
    const source = path.join(root, 'vector-chart.pdf');
    await fs.writeFile(source, buildVectorChartPdf());
    const tablePath = path.join(root, 'table.pdf');
    await fs.copyFile(path.join(fixtureRoot, 'tables-bordered.pdf'), tablePath);
    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    const opened = await manager.open({ source });
    for (const mode of ['text', 'balanced']) {
        const { elements } = await manager.getPages({ ...opened, mode });
        assert.ok(elements.some(element => element.text === '30 m'));
        assert.equal(elements.some(element => element.type === 'figure'), false);
    }
    const { elements } = await manager.getPages({ ...opened, mode: 'fidelity' });
    const figures = elements.filter(element => element.type === 'figure');
    assert.equal(figures.length, 2);
    const [fraction, figure] = figures.map(value => FigureElementSchema.parse(value));
    assert.equal(fraction.figureKind, 'vector_region');
    assert.ok(fraction.bbox.x <= 75 && fraction.bbox.x + fraction.bbox.width >= 190);
    assert.ok(fraction.bbox.y <= 97 && fraction.bbox.y + fraction.bbox.height >= 148);
    assert.ok((await manager.readResource(fraction.asset.uri)).blob);
    assert.equal(figure.figureKind, 'vector_region');
    assert.equal(figure.asset.sha256, null);
    assert.deepEqual(figure.citation.bbox, figure.asset.deferredRender.bbox);
    const { x, y, width, height } = figure.bbox;
    assert.ok(x <= 55 && y <= 260 && y > 200 && x + width >= 460 && y + height >= 512);
    const resource = await manager.readResource(figure.asset.uri);
    const crop = Buffer.from(resource.blob, 'base64');
    assert.equal(resource.mimeType, 'image/png');
    assert.equal(crop.readUInt32BE(16), Math.ceil(width));
    assert.equal(crop.readUInt32BE(20), Math.ceil(height));
    const rendered = await manager.renderPage({ ...opened, page: 1, bbox: figure.bbox, format: 'png' });
    assert.equal((await manager.readResource(rendered.uri)).blob, resource.blob);
    const search = await manager.search({ ...opened, query: '30 m', strategy: 'phrase' });
    assert.ok(search.results.some(hit => hit.type === 'block'));
    const nativeTable = await manager.open({ source: tablePath });
    const table = await manager.getPages({ ...nativeTable, mode: 'fidelity' });
    assert.ok(table.elements.some(element => element.type === 'table'));
    assert.equal(table.elements.some(element => element.type === 'figure'), false);
});

test('independently positioned columns retain column-major deterministic order', async t => {
    const manager = await managerFor(t);
    const first = await modelFor(manager, 'multi-column.pdf');
    const texts = first.model.elements.filter(element => element.type === 'block').map(element => element.text);
    assert.equal(texts[0], 'LAYOUT HEADING');
    assert.ok(texts.findIndex(text => text.startsWith('Right column')) > texts.findLastIndex(text => text.startsWith('Left column')));
    assert.ok(texts.at(-1).startsWith('Spanning footer'));
    const firstOrder = first.model.elements.map(element => element.id);
    await manager.closeDocument(first.opened);
    const second = await modelFor(manager, 'multi-column.pdf');
    assert.deepEqual(second.model.elements.map(element => element.id), firstOrder);
    await manager.closeDocument(second.opened);
});

test('native numeric columns follow their aligned edges and retain detached headers', async t => {
    const { root, config } = await temporaryConfig(t, { ocrPolicy: 'off' });
    const source = path.join(root, 'power-reserves.pdf');
    const expected = [['', 'Allocation', 'Available', 'Balance'],
        ['South', '18,763,272.5', '13.25', '-76.5%'], ['East', '831.2', '4,370,894.25', '16.3%'],
        ['North', '16,772.8', '837.6', '-1.4%'], ['West', '4.7', '2,217.72', 'N/A']];
    await fs.writeFile(source, buildRightAlignedTablePdf(expected));
    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    const opened = await manager.open({ source });
    const { elements } = await manager.getPages({ ...opened, mode: 'text' });
    const [table] = elements.filter(element => element.type === 'table');
    assert.deepEqual(table.rows, expected);
    assert.equal(table.cells[0].bbox, null);
    assert.ok(table.cells.slice(1).every(cell => cell.bbox?.width > 0));
    assert.ok(table.readingOrder < elements.find(element => element.text?.includes('auditor')).readingOrder);
    const [hit] = (await manager.search({ ...opened, query: '18,763,272.5', strategy: 'phrase' })).results;
    assert.deepEqual(hit.citation.bbox, table.cells.find(cell => cell.text === expected[1][1]).bbox);
});

test('native contents leaders and two-column prose keep their text and order', () => {
    const viewport = { width: 600, height: 800 };
    const span = (str, x, yTop) => ({ str, x, yTop, w: str.length * 4, h: 10, bbox: { x, y: yTop, width: str.length * 4, height: 10 } });
    const contents = [
        span('System setup', 60, 60), span('.........................', 200, 60), span('7', 480, 60),
        span('Calibration steps ................................', 60, 80), span('13', 480, 80),
        span('Maintenance schedule .............................', 60, 100), span('25', 480, 100),
    ];
    assert.equal(detectTables(contents, viewport).tables.length, 0);
    const prose = [
        span('The shelter holds 24 emergency cots.', 48, 90), span('Check the building before 18 hours.', 330, 90),
        span('The new entry code is 500.', 48, 114), span('Report any missing furniture to staff.', 330, 114),
        span('Store all blankets on shelves.', 48, 138), span('The evening shift begins at 16 hours.', 330, 138),
        span('Only staff may lock the rear door.', 330, 162),
        span('Packet revision for the emergency exercise.', 48, 298),
    ];
    const detected = detectTables(prose, viewport);
    assert.equal(detected.tables.length, 0);
    const { blocks } = buildTextBlocks(detected.nonTableItems, viewport);
    assert.match(blocks.at(-1).text, /emergency exercise/);
    assert.deepEqual(blocks.flatMap(block => block.spans).map(item => item.str).sort(), prose.map(item => item.str).sort());
});

test('inline style fragments do not create columns in side-by-side prose', () => {
    const viewport = { width: 600, height: 600 };
    const phrases = [
        ['The shelter holds 24', 'emergency cots.', 'Check the building', 'before 18 hours.'],
        ['The new entry code', 'is 500.', 'Report any missing', 'furniture to staff.'],
        ['Store all blankets', 'on shelves.', 'The evening shift', 'begins at 16 hours.'],
        ['Ask the duty manager', 'for a key.', 'Check each entrance', 'for loose hinges.'],
        ['Inform the next shift', 'of any changes.', 'Only staff may lock', 'the rear door.'],
    ];
    const items = phrases.flatMap((row, index) => {
        const yTop = 56 + index * 40;
        const xs = [48, 52 + row[0].length * 4, 330, 334 + row[2].length * 4];
        return row.map((str, column) => {
            const x = xs[column];
            const w = str.length * 4;
            return { str, x, yTop, w, h: 10, bbox: { x, y: yTop, width: w, height: 10 } };
        });
    });
    const detected = detectTables(items, viewport);
    assert.deepEqual(detected.tables, []);
    const { blocks } = buildTextBlocks(detected.nonTableItems, viewport);
    assert.match(blocks[4].text, /Inform the next shift/);
    assert.match(blocks[5].text, /Check the building/);
    assert.ok(blocks.every(block => block.bbox?.width > 0));
});

test('native table inference preserves spans outside the final column anchors', () => {
    const viewport = { width: 600, height: 800 };
    const items = ['surveyor', 'inspector', 'supervisor', 'operator', 'reviewer', 'coordinator'].flatMap((label, row) => {
        const yTop = 60 + row * 16;
        return [[`Entry ${row + 1}`, 36], ['17', 158], [label, 300 + 22 * row]].map(([str, x]) => ({
            str, x, yTop, w: 26, h: 10, bbox: { x, y: yTop, width: 26, height: 10 },
        }));
    });
    const { tables, nonTableItems } = detectTables(items, viewport);
    assert.equal(tables.length, 1);
    const surviving = [...tables.flatMap(table => table.rows.flat()), ...nonTableItems.map(item => item.str)].filter(Boolean);
    assert.deepEqual(surviving.sort(), items.map(item => item.str).sort());
    assert.equal(nonTableItems[0], items[2]);
    assert.equal(nonTableItems[1], items[5]);
});

test('banded native tables preserve grouped headers, signed cells and external notes', async t => {
    const { root, config } = await temporaryConfig(t, { ocrPolicy: 'off' });
    const source = path.join(root, 'transport.pdf');
    const rows = Array.from({ length: 8 }, (_, index) => [`District ${index + 1}`, '-128.25', `${index + 1}.50`, '13.25', '1,206.75', '61.50']);
    rows[3][1] = '-17.25';
    await fs.writeFile(source, buildBandedTablePdf(rows));
    const manager = await new DocumentManager(config).init();
    t.after(() => manager.close());
    const opened = await manager.open({ source });
    const { elements } = await manager.getPages({ ...opened, mode: 'text' });
    const [table] = elements.filter(element => element.type === 'table');
    assert.deepEqual(table.rows, [['', 'Net cargo changes', '', '', '', ''], ['Region', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'], ...rows]);
    assert.equal(table.headerRows, 2);
    assert.equal(table.cells.find(cell => cell.text === 'Net cargo changes').columnSpan, 5);
    const cell = table.cells.find(cell => cell.text === '-17.25');
    assert.ok(cell.bbox.width > 0);
    const [hit] = (await manager.search({ ...opened, query: '-17.25', strategy: 'phrase' })).results;
    assert.deepEqual(hit.citation.bbox, cell.bbox);
    assert.ok(elements.find(element => element.text === 'Weekly transport audit').readingOrder < table.readingOrder);
    assert.ok(elements.find(element => element.text.includes('weekend')).readingOrder > table.readingOrder);
});

test('semantic headings, nested lists, ordered starts, and code blocks survive real extraction into Markdown', async t => {
    const manager = await managerFor(t);
    const sample = await modelFor(manager, 'semantic-blocks.pdf');
    const blocks = sample.model.elements.filter(element => element.type === 'block');
    assert.deepEqual(blocks.filter(block => block.role === 'heading').map(block => block.headingLevel), [1, 2]);
    assert.deepEqual(blocks.filter(block => block.role === 'list').map(block => [block.listKind, block.listLevel, block.listStart, block.listContinuation]), [
        ['ordered', 0, 1, false], ['unordered', 1, null, false], ['ordered', 0, 4, false], ['ordered', 0, 4, true],
    ]);
    const continued = blocks.filter(block => block.role === 'list').slice(-2);
    assert.equal(continued[0].listItemId, continued[1].listItemId);
    assert.ok(blocks.some(block => block.role === 'code'));
    const markdown = await manager.getPages({ ...sample.opened, pages: [1], outputFormat: 'markdown', tableDetail: 'full' });
    assert.match(markdown.markdown, /^<!-- pdf-decompiler page=1 -->/);
    assert.match(markdown.markdown, /# PRIMARY HEADING/);
    assert.match(markdown.markdown, /    - Nested unordered item/);
    assert.match(markdown.markdown, /4\. Ordered restart item/);
    assert.match(markdown.markdown, /    Continuation paragraph for ordered item/);
    assert.match(markdown.markdown, /```/);
    await manager.closeDocument(sample.opened);
});

test('public parser code schema rejects arbitrary backend strings', () => {
    assert.equal(ParserErrorCodeSchema.safeParse('PDF_INVALID_XREF').success, true);
    assert.equal(ParserErrorCodeSchema.safeParse('backend said bad xref').success, false);
});

test('three-column word-level prose stays out of tables and preserves column reading order and spans', () => {
    const viewport = { width: 620, height: 800 };
    const cols = [
        { x: 40, lines: ['First column explains how', 'recursive cuts separate', 'narrow newspaper columns', 'without merging lines across', 'adjacent gutters cleanly.'] },
        { x: 230, lines: ['Second column continues the', 'article body after the first', 'column finishes its bottom', 'line and preserves paragraph', 'cohesion inside the column.'] },
        { x: 420, lines: ['Third column finishes the', 'page after the middle column', 'and keeps every word span', 'intact with valid bounding', 'boxes and exact order.'] },
    ];
    const items = [];
    for (let row = 0; row < 5; row += 1) {
        const yTop = 80 + row * 12;
        for (const col of cols) {
            let cursor = col.x;
            for (const word of col.lines[row].split(' ')) {
                const w = word.length * 4.5;
                items.push({ str: word, x: cursor, yTop, w, h: 9, bbox: { x: cursor, y: yTop, width: w, height: 9 } });
                cursor += w + 3.5;
            }
        }
    }
    const detected = detectTables(items, viewport);
    assert.equal(detected.tables.length, 0);
    const { blocks } = buildTextBlocks(detected.nonTableItems, viewport);
    const joined = blocks.map(block => block.text).join('\n');
    const idx1 = joined.indexOf('First column explains');
    const idx2 = joined.indexOf('Second column continues');
    const idx3 = joined.indexOf('Third column finishes');
    assert.ok(idx1 >= 0 && idx2 > idx1 && idx3 > idx2, `Expected 3-column reading order, got:\n${joined}`);
    assert.equal(blocks.reduce((sum, block) => sum + block.spans.length, 0), items.length);
});

test('mid-page spanning banners partition upper and lower columns and drop caps do not swallow body lines', () => {
    const viewport = { width: 600, height: 800 };
    const span = (str, x, yTop, w, h = 10) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h } });
    const items = [
        // Upper 2-column band
        span('Upper left line one', 50, 80, 180), span('Upper right line one', 320, 80, 180),
        span('Upper left line two', 50, 94, 180), span('Upper right line two', 320, 94, 180),
        // Mid-page wide spanning banner
        span('Wide mid-page spanning banner across both columns', 50, 140, 460, 13),
        // Lower 2-column band with giant section numeral on far left
        span('3', 18, 180, 24, 52),
        span('Lower left line one', 50, 184, 180), span('Lower right line one', 320, 184, 180),
        span('Lower left line two', 50, 198, 180), span('Lower right line two', 320, 198, 180),
    ];
    const { blocks } = buildTextBlocks(items, viewport);
    const joined = blocks.map(block => block.text).join('\n');
    const order = [
        'Upper left line one', 'Upper left line two',
        'Upper right line one', 'Upper right line two',
        'Wide mid-page spanning banner',
        'Lower left line one', 'Lower left line two',
        'Lower right line one', 'Lower right line two',
    ].map(needle => joined.indexOf(needle));
    for (let i = 1; i < order.length; i += 1) {
        assert.ok(order[i - 1] >= 0 && order[i] > order[i - 1], `Out-of-order at index ${i}:\n${joined}`);
    }
    assert.ok(!joined.includes('3Lower left'), 'Giant numeral must not swallow adjacent body lines');
    assert.equal(blocks.reduce((sum, block) => sum + block.spans.length, 0), items.length);
});

test('vector lattice table reconstructs merged spans, splits packed cells with word conservation, and prunes empty gutters', () => {
    const viewport = { width: 600, height: 800 };
    const span = (str, x, yTop, w, h = 10) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h } });
    // Grid: x = [50, 170, 290, 310 (empty padding col), 430], y = [100, 125, 150, 175]
    // Top row merges cols 1..3 (missing v-lines at x=290 and x=310 on y=[100,125])
    // Left col merges rows 1..2 (missing h-line at y=150 on x=[50,170])
    const vectors = [
        // Horizontal lines
        [50, 100, 430, 100.5, true, false],
        [50, 125, 430, 125.5, true, false],
        [170, 150, 430, 150.5, true, false], // missing between x=50..170 -> rowSpan=2
        [50, 175, 430, 175.5, true, false],
        // Vertical lines
        [50, 100, 50.5, 175, true, false],
        [170, 100, 170.5, 175, true, false],
        [290, 125, 290.5, 175, true, false], // starts at y=125 -> top row columnSpan across cols 1..3
        [310, 125, 310.5, 175, true, false], // empty padding column between 290 and 310
        [430, 100, 430.5, 175, true, false],
    ];
    const items = [
        span('Metric', 60, 108, 40),
        span('FY 2025 Totals', 210, 108, 95),
        span('Revenue', 60, 144, 45),
        // Packed single span crossing vertical rules x=290 and x=310!
        span('$120,500 $135,750', 185, 133, 210),
        span('$98,200', 185, 158, 45),
        span('$112,400', 330, 158, 50),
        span('Footnotes outside table.', 50, 210, 120),
    ];
    const readWords = () => [
        { text: '$120,500', box: [185, 133, 235, 143] },
        { text: '$135,750', box: [330, 133, 385, 143] },
    ];
    const res = extractVectorTables(vectors, items, viewport, readWords);
    assert.equal(res.tables.length, 1);
    const [table] = res.tables;
    assert.deepEqual(table.rows, [
        ['Metric', 'FY 2025 Totals', ''],
        ['Revenue', '$120,500', '$135,750'],
        ['', '$98,200', '$112,400'],
    ]);
    // Empty padding column pruned, so super-header spans the 2 remaining numeric columns
    assert.equal(table.cells[0][1].columnSpan, 2);
    assert.equal(table.cells[1][0].rowSpan, 2);
    assert.equal(res.nonTableItems.length, 1);
    assert.equal(res.nonTableItems[0].str, 'Footnotes outside table.');
});

test('booktabs horizontal rules reconstruct tables with spanning headers and reject newspaper prose grids', () => {
    const viewport = { width: 600, height: 800 };
    const span = (str, x, yTop, w, h = 10) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h } });
    // Booktabs table with leading caption band separated by a rule, spanning super-header, and 3 body rows
    const booktabsVectors = [
        [60, 70, 520, 70.5, true, false],   // header rule above caption
        [60, 100, 520, 100.5, true, false], // toprule
        [60, 140, 520, 140.5, true, false], // midrule
        [60, 200, 520, 200.5, true, false], // bottomrule
    ];
    const booktabsItems = [
        span('Table 1. Quarterly accuracy benchmark', 60, 80, 210),
        span('Evaluation Split', 245, 106, 175), // spans cols 1 and 2
        span('Model', 65, 122, 40), span('Dev (%)', 235, 122, 45), span('Held-Out (%)', 385, 122, 70),
        span('Baseline', 65, 148, 50), span('34.5', 245, 148, 25), span('39.4', 405, 148, 25),
        span('Lattice', 65, 164, 45), span('58.0', 245, 164, 25), span('48.1', 405, 164, 25),
        span('Full Vector', 65, 180, 60), span('65.5', 245, 180, 25), span('52.9', 405, 180, 25),
    ];
    const res = extractVectorTables(booktabsVectors, booktabsItems, viewport);
    assert.equal(res.tables.length, 1);
    const [table] = res.tables;
    assert.equal(table.headerRows, 2);
    assert.equal(table.cells[0][1].columnSpan, 2);
    assert.deepEqual(table.rows, [
        ['', 'Evaluation Split', ''],
        ['Model', 'Dev (%)', 'Held-Out (%)'],
        ['Baseline', '34.5', '39.4'],
        ['Lattice', '58.0', '48.1'],
        ['Full Vector', '65.5', '52.9'],
    ]);
    // Leading caption band stays outside table
    assert.equal(res.nonTableItems.length, 1);
    assert.match(res.nonTableItems[0].str, /Table 1\./);

    // Negative control: 2-column wrapped newspaper prose between horizontal rules must be rejected
    const newsVectors = [
        [50, 100, 520, 100.5, true, false],
        [50, 220, 520, 220.5, true, false],
    ];
    const newsItems = [
        span('The film is a character-driven', 55, 112, 180), span('Opens with monster mayhem', 300, 112, 180),
        span('drama, but also one that is', 55, 126, 175), span('before turning into a funny satire', 300, 126, 185),
        span('sending a message about social', 55, 140, 180), span('of genre film-making and then a', 300, 140, 185),
        span('mores and their malleability.', 55, 154, 175), span('charming family comedy-drama.', 300, 154, 180),
    ];
    const newsRes = extractVectorTables(newsVectors, newsItems, viewport);
    assert.equal(newsRes.tables.length, 0);
    assert.equal(newsRes.nonTableItems.length, newsItems.length);
});

test('vector table bounds fail soft on dense vectors and oversized expanded grids without dropping source text', () => {
    const span = (str, x, yTop, w, h = 6) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h } });

    // 1. Dense input vectors (> maxInputVectors) fail soft immediately with 100% text preserved
    const denseVectors = Array.from({ length: VECTOR_TABLE_LIMITS.maxInputVectors + 10 }, (_, i) => [20, 20 + i * 0.1, 500, 20.5 + i * 0.1, true, false]);
    const smallItems = [span('A', 40, 40, 10), span('B', 200, 40, 10), span('1', 40, 60, 10), span('2', 200, 60, 10)];
    const denseRes = extractVectorTables(denseVectors, smallItems, { width: 612, height: 792 });
    assert.equal(denseRes.tables.length, 0);
    assert.deepEqual(denseRes.nonTableItems, smallItems);

    // 2. Dense stroked-rectangle amplification (4x segments > maxRawSegments) fails soft with 100% text preserved
    const rectGrid = [];
    for (let r = 0; r < 50; r += 1) {
        for (let c = 0; c < 50; c += 1) {
            rectGrid.push([20 + c * 10, 20 + r * 12, 29 + c * 10, 31 + r * 12, true, true]);
        }
    }
    assert.ok(rectGrid.length <= VECTOR_TABLE_LIMITS.maxInputVectors && rectGrid.length * 4 > VECTOR_TABLE_LIMITS.maxRawSegments);
    const rectRes = extractVectorTables(rectGrid, smallItems, { width: 612, height: 792 });
    assert.equal(rectRes.tables.length, 0);
    assert.deepEqual(rectRes.nonTableItems, smallItems);

    // 3. Large synthetic expanded-row lattice grid (> maxLatticeRows) fails soft without dropping spans
    const tallViewport = { width: 800, height: 4000 };
    const tallVectors = [
        [40, 20, 740, 20.5, true, false],
        [40, 45, 740, 45.5, true, false],
        [40, 3980, 740, 3980.5, true, false],
        [40, 20, 40.5, 3980, true, false],
        [390, 20, 390.5, 3980, true, false],
        [740, 20, 740.5, 3980, true, false],
    ];
    const tallItems = [];
    const totalRows = VECTOR_TABLE_LIMITS.maxLatticeRows + 40;
    for (let r = 0; r < totalRows; r += 1) {
        const y = 55 + r * 14;
        tallItems.push(span(`Row${r}`, 55, y, 40, 8), span(`${r}.25`, 420, y, 30, 8));
    }
    const tallRes = extractVectorTables(tallVectors, tallItems, tallViewport);
    assert.equal(tallRes.tables.length, 0);
    assert.equal(tallRes.nonTableItems.length, tallItems.length);

    // 4. Oversized booktabs (> maxBooktabsRows) and extreme-span rules fail soft cleanly
    const booktabsRules = [
        [40, 20, 740, 20.5, true, false],
        [40, 45, 740, 45.5, true, false],
        [40, 3980, 740, 3980.5, true, false],
    ];
    const booktabsRes = extractVectorTables(booktabsRules, tallItems, tallViewport);
    assert.equal(booktabsRes.tables.length, 0);
    assert.equal(booktabsRes.nonTableItems.length, tallItems.length);

    // 5. Text-preservation invariant: every non-vertical span appears in either a table cell or nonTableItems (never dropped)
    const normalViewport = { width: 600, height: 800 };
    const normalVectors = [
        [50, 100, 350, 100.5, true, false],
        [50, 125, 350, 125.5, true, false],
        [50, 150, 350, 150.5, true, false],
        [50, 100, 50.5, 150, true, false],
        [200, 100, 200.5, 150, true, false],
        [350, 100, 350.5, 150, true, false],
    ];
    const mixedItems = [
        span('Metric', 60, 108, 40), span('Value', 220, 108, 35),
        span('Alpha', 60, 133, 35), span('42.5', 220, 133, 25),
        span('Stray margin note', 360, 133, 90),
    ];
    const mixedRes = extractVectorTables(normalVectors, mixedItems, normalViewport);
    assert.equal(mixedRes.tables.length, 1);
    const tableText = mixedRes.tables.flatMap(t => t.rows.flat()).join(' ');
    const nonTableText = mixedRes.nonTableItems.map(i => i.str).join(' ');
    for (const item of mixedItems) {
        assert.ok(tableText.includes(item.str) || nonTableText.includes(item.str), `Dropped span: ${item.str}`);
    }
});

test('segmented zebra-shaded multi-year financial tables stay unified with detached headers while side-by-side tables stay separate', () => {
    const viewport = { width: 612, height: 792 };
    const span = (str, x, yTop, w = 36, h = 8) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h }, vertical: false });

    // 1. Multi-year financial table: 4 per-column filled rects per zebra row with 10pt spacer gaps + detached year/super headers
    const zebraVectors = [];
    for (let r = 0; r < 6; r += 1) {
        const y0 = 132 + r * 28;
        const y1 = y0 + 14;
        zebraVectors.push(
            [18, y0, 368, y1, false, true],
            [368, y0, 434, y1, false, true],
            [444, y0, 508, y1, false, true],
            [518, y0, 588, y1, false, true],
        );
    }
    const zebraItems = [
        span('Year Ended December 31,', 440, 106, 90),
        span('2017', 400, 120, 20), span('2018', 474, 120, 20), span('2019', 548, 120, 20),
    ];
    const labels = ['Net product sales', 'Net service sales', 'Total net sales', 'Cost of sales', 'Operating income', 'Net income',
        'Basic EPS', 'Diluted EPS', 'Cash provided', 'Free cash flow', 'Total assets', 'Total equity'];
    for (let r = 0; r < labels.length; r += 1) {
        const y = 134 + r * 14;
        zebraItems.push(
            span(labels[r], 20, y, 90),
            span(`${1000 + r * 100}`, 402, y, 28),
            span(`${2000 + r * 100}`, 476, y, 28),
            span(`${3000 + r * 100}`, 550, y, 28),
        );
    }
    const zebraRes = extractVectorTables(zebraVectors, zebraItems, viewport);
    assert.equal(zebraRes.tables.length, 1, 'zebra-shaded multi-year table must not split across 10pt spacer gaps');
    const [finTable] = zebraRes.tables;
    assert.ok(finTable.bbox.x <= 20 && finTable.bbox.x + finTable.bbox.width >= 580);
    const finText = finTable.rows.map(r => r.join(' | ')).join('\n');
    assert.match(finText, /2017.*2018.*2019/);
    const netRow = finTable.rows.find(r => r.join(' ').includes('Net income'));
    assert.ok(netRow, 'Net income row must be present');
    assert.ok(netRow.join(' ').includes('1500') && netRow.join(' ').includes('2500') && netRow.join(' ').includes('3500'));

    // 2. Adjacent labeled tables must stay independent as the gutter narrows.
    const dualVectors = [
        [30, 100, 280, 100.5, true, false], [30, 120, 280, 120.5, true, false], [30, 180, 280, 180.5, true, false],
        [304, 100, 560, 100.5, true, false], [304, 120, 560, 120.5, true, false], [304, 180, 560, 180.5, true, false],
    ];
    const dualItems = [
        span('Left Item', 36, 106, 50), span('Left Val', 210, 106, 40),
        span('Right Item', 310, 106, 55), span('Right Val', 490, 106, 45),
        span('Alpha unit', 36, 128, 50), span('10.5', 215, 128, 25),
        span('Gamma unit', 310, 128, 55), span('88.2', 495, 128, 25),
        span('Beta unit', 36, 148, 50), span('20.5', 215, 148, 25),
        span('Delta unit', 310, 148, 55), span('99.4', 495, 148, 25),
        span('Total left', 36, 166, 50), span('31.0', 215, 166, 25),
        span('Total right', 310, 166, 55), span('187.6', 495, 166, 30),
    ];
    const assertSeparateTables = ({ vectors, items, page, leftEnd, rightStart }) => {
        const tables = extractVectorTables(vectors, items, page).tables.sort((a, b) => a.bbox.x - b.bbox.x);
        assert.deepEqual(tables.map(table => table.rows), [
            [['Left Item', 'Left Val'], ['Alpha unit', '10.5'], ['Beta unit', '20.5'], ['Total left', '31.0']],
            [['Right Item', 'Right Val'], ['Gamma unit', '88.2'], ['Delta unit', '99.4'], ['Total right', '187.6']],
        ], `${page.width}pt page, ${rightStart - leftEnd}pt gutter`);
        for (const [side, table] of tables.entries()) {
            for (const cell of table.cells.flat()) {
                assert.ok(cell.bbox.width > 0 && cell.bbox.height > 0);
                assert.ok(side === 0 ? cell.bbox.x + cell.bbox.width <= leftEnd : cell.bbox.x >= rightStart);
            }
        }
    };
    for (const gutter of [24, 12, 10, 8]) {
        const shift = 24 - gutter;
        const vectors = dualVectors.map(([left, top, right, bottom, ...flags]) =>
            left < 304 ? [left, top, right, bottom, ...flags] : [left - shift, top, right - shift, bottom, ...flags]);
        const items = dualItems.map(item => item.x < 304 ? item : span(item.str, item.x - shift, item.yTop, item.w, item.h));
        assertSeparateTables({ vectors, items, page: viewport, leftEnd: 280, rightStart: 280 + gutter });
    }

    const a5 = { width: 420, height: 595 };
    const a5Items = dualItems.map((item, index) =>
        span(item.str, [36, 133, 198, 262][index % 4], item.yTop, Math.min(item.w, 36), item.h));
    for (const rightEnd of [300, 308]) {
        const a5Vectors = [100, 120, 180].flatMap(y => [
            [30, y, 180, y + 0.5, true, false], [192, y, rightEnd, y + 0.5, true, false],
        ]);
        assertSeparateTables({ vectors: a5Vectors, items: a5Items, page: a5, leftEnd: 180, rightStart: 192 });
    }
});

test('unmapped font encodings route away from garbled native text to OCR or explicit visual fallback', async () => {
    const viewport = { width: 612, height: 792, rotation: 0, scale: 1 };
    const garbledItems = [
        { str: 'kQQtPRR', x: 50, yTop: 100, w: 40, h: 10, bbox: { x: 50, y: 100, width: 40, height: 10 } },
        { str: 'XZWqrst', x: 150, yTop: 100, w: 40, h: 10, bbox: { x: 150, y: 100, width: 40, height: 10 } },
        { str: 'mNpQrSt', x: 250, yTop: 100, w: 40, h: 10, bbox: { x: 250, y: 100, width: 40, height: 10 } },
        { str: 'aBcDeFg', x: 350, yTop: 100, w: 40, h: 10, bbox: { x: 350, y: 100, width: 40, height: 10 } },
    ];
    const cleanItems = [
        { str: 'Consolidated Statements of Operations Net income $11,588 million', x: 50, yTop: 100, w: 300, h: 10, bbox: { x: 50, y: 100, width: 300, height: 10 } },
    ];
    const replacementItems = [
        { str: '\uFFFD'.repeat(30), x: 50, yTop: 100, w: 120, h: 10, bbox: { x: 50, y: 100, width: 120, height: 10 } },
    ];

    assert.equal(hasUnmappedFontEncoding(cleanItems, { nonWhitespaceChars: 55, unmappedChars: 0, unmappedRatio: 0, corrupted: false }), false);
    assert.equal(hasUnmappedFontEncoding(replacementItems, null), true);
    assert.equal(hasUnmappedFontEncoding(garbledItems, { nonWhitespaceChars: 28, unmappedChars: 28, unmappedRatio: 1, corrupted: true }), true);

    const profile = buildPageProfile(47, garbledItems, [], new Map(), viewport, [], 0, null, {
        nonWhitespaceChars: 28, unmappedChars: 28, unmappedRatio: 1, corrupted: true,
    });
    assert.equal(profile.unmappedTextEncoding, true);
    const routing = decidePageRouting(profile);
    assert.deepEqual(routing, {
        extractionMode: 'ocr',
        routingMode: 'page_ocr',
        contentClass: 'scan_like',
        filteredReason: null,
    });

    const mockPdfjsPage = {
        getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
        getAnnotations: async () => [],
        getStructTree: async () => null,
        cleanup: () => {},
    };
    const fallbackResult = await processOnePage({
        pageNum: 47,
        pdfjsPage: mockPdfjsPage,
        viewport,
        pageHeight: viewport.height,
        rawItems: garbledItems,
        mcidMap: new Map(),
        resolveDestination: async () => null,
        textEncoding: { nonWhitespaceChars: 28, unmappedChars: 28, unmappedRatio: 1, corrupted: true },
    }, new Set(), 1200, { allowOcr: false, allowVisualFallback: false, ocrPolicy: 'off' });

    assert.equal(fallbackResult.extractionMode, 'visual_fallback');
    assert.doesNotMatch(fallbackResult.text, /kQQtPRR/);
    assert.match(fallbackResult.text, /pdf_render_page/);
    assert.equal(fallbackResult.rawTables.length, 0);
    assert.match(fallbackResult.fallbackReason, /unmapped or corrupted font encoding/i);
    assert.ok(fallbackResult.warnings.some(w => w.code === 'unmapped_font_encoding'));

    // Deferred OCR mode on large documents discards garbled text and emits both warnings
    const deferredResult = await processOnePage({
        pageNum: 47,
        pdfjsPage: mockPdfjsPage,
        viewport,
        pageHeight: viewport.height,
        rawItems: garbledItems,
        mcidMap: new Map(),
        resolveDestination: async () => null,
        textEncoding: { nonWhitespaceChars: 28, unmappedChars: 28, unmappedRatio: 1, corrupted: true },
    }, new Set(), 1200, { allowOcr: true, allowVisualFallback: false, ocrPolicy: 'auto', deferOcr: true });
    assert.equal(deferredResult.extractionMode, 'visual_fallback');
    assert.equal(deferredResult.ocrAttempted, false);
    assert.doesNotMatch(deferredResult.text, /kQQtPRR/);
    assert.ok(deferredResult.warnings.some(w => w.code === 'unmapped_font_encoding'));
    assert.ok(deferredResult.warnings.some(w => w.code === 'ocr_deferred_large_document'));

    // Negative control: intentionally mapped Private Use Area (U+E001..U+E01A) via explicit /ToUnicode must stay native
    const puaCmap = [
        '/CIDInit /ProcSet findresource begin',
        '12 dict begin',
        'begincmap',
        '/CIDSystemInfo << /Registry (Custom) /Ordering (PUA) /Supplement 0 >> def',
        '/CMapName /CustomPUA def',
        '/CMapType 2 def',
        '1 begincodespacerange <21> <3A> endcodespacerange',
        '1 beginbfrange <21> <3A> <E001> endbfrange',
        'endcmap',
        'CMapName currentdict /CMap defineresource pop',
        'end end',
    ].join('\n');
    const puaStream = 'BT /F1 12 Tf 50 700 Td (!"#$%&()*+,-./0123456789:) Tj ET';
    const puaObjs = [
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >> endobj',
        '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 5 0 R >> endobj',
        `5 0 obj << /Length ${puaCmap.length} >> stream\n${puaCmap}\nendstream endobj`,
        `6 0 obj << /Length ${puaStream.length} >> stream\n${puaStream}\nendstream endobj`,
    ];
    let puaPdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const obj of puaObjs) { offsets.push(puaPdf.length); puaPdf += `${obj}\n`; }
    const xrefPos = puaPdf.length;
    puaPdf += `xref\n0 ${puaObjs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= puaObjs.length; i += 1) puaPdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    puaPdf += `trailer << /Size ${puaObjs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
    const puaExtracted = await extractPageContent(Buffer.from(puaPdf, 'latin1'), undefined, 1200, { ocrPolicy: 'off' });
    assert.equal(puaExtracted.pages[0].extractionMode, 'native');
    assert.ok(!puaExtracted.pages[0].warnings.some(w => w.code === 'unmapped_font_encoding'));
    assert.ok(puaExtracted.pages[0].text.includes('\uE001\uE002\uE003'));

    // Atomic page replacement in mergeCanonicalModels purges stale deferred elements, assets, and warnings
    const baseModel = {
        documentId: 'doc_a', extractionFingerprint: 'fp_a', metadata: {}, outline: [], totalPages: 2, processedPages: 2, partial: null,
        pages: [{ number: 1, warnings: [] }, { number: 2, warnings: [{ code: 'ocr_deferred_large_document', page: 2 }] }],
        elements: [
            { id: 'block:1:1', page: 1, readingOrder: 0 },
            { id: 'figure:2:1', page: 2, readingOrder: 0 },
        ],
        assets: [{ id: 'asset:2:figure:1', deferredRender: { page: 2 } }],
        warnings: [{ code: 'ocr_deferred_large_document', page: 2 }],
    };
    const recoveredModel = {
        documentId: 'doc_a', extractionFingerprint: 'fp_a', metadata: {}, outline: [], totalPages: 2, processedPages: 1, partial: null,
        pages: [{ number: 2, warnings: [{ code: 'unmapped_font_encoding', page: 2 }] }],
        elements: [{ id: 'block:2:1', page: 2, readingOrder: 0 }],
        assets: [],
        warnings: [{ code: 'unmapped_font_encoding', page: 2 }],
    };
    const merged = mergeCanonicalModels(baseModel, recoveredModel);
    assert.deepEqual(merged.elements.map(e => e.id), ['block:1:1', 'block:2:1']);
    assert.equal(merged.assets.length, 0);
    assert.ok(!merged.warnings.some(w => w.code === 'ocr_deferred_large_document'));
    assert.ok(merged.warnings.some(w => w.code === 'unmapped_font_encoding' && w.page === 2));
});

test('document-supported tableContext attaches verbatim title, units, headers, matched rows, and union sourceBbox', () => {
    const table = {
        id: 'table:56:1',
        type: 'table',
        page: 56,
        bbox: { x: 33, y: 137, width: 528, height: 300 },
        headerRows: 1,
        rows: [
            ['Year Ended June 30,', '', '2024', '', '2023'],
            ['Revenue', '$', '245,122', '$', '211,915'],
            ['Net income', '$', '88,136', '$', '72,361'],
        ],
    };
    const pageElements = [
        { id: 'block:56:3', type: 'block', page: 56, bbox: { x: 254, y: 99, width: 86, height: 10 }, text: 'INCOME STATEMENTS' },
        { id: 'block:56:4', type: 'block', page: 56, bbox: { x: 33, y: 120, width: 115, height: 8 }, text: '(In millions, except per share amounts)' },
        table,
    ];
    const matched = findMatchingTableRowIndexes(table, ['net', 'income'], true);
    assert.deepEqual(matched, [2]);
    const ctx = buildTableContext(table, pageElements, matched);
    assert.equal(ctx.title, 'INCOME STATEMENTS');
    assert.equal(ctx.units, '(In millions, except per share amounts)');
    assert.deepEqual(ctx.headers, [['Year Ended June 30,', '', '2024', '', '2023']]);
    assert.deepEqual(ctx.matchedRows, [{ rowNumber: 3, cells: ['Net income', '$', '88,136', '$', '72,361'] }]);
    assert.deepEqual(ctx.contextElementIds, ['block:56:4', 'block:56:3']);
    assert.equal(ctx.sourceBbox.y, 99);

    // Negative control: plain headerless table with no title/units returns null
    const plainTable = { id: 'table:1:1', type: 'table', page: 1, bbox: { x: 40, y: 300, width: 200, height: 60 }, headerRows: 0, rows: [['A', '1']] };
    assert.equal(buildTableContext(plainTable, [plainTable]), null);
});

test('numbered figure captions are matched in the same column', () => {
    const image = { x: 260, yTop: 20, w: 160, h: 100 };
    const block = (text, x, y, width) => ({ text, bbox: { x, y, width, height: 10 } });
    const heading = block('Nearby heading', 70, 16, 120);
    const unrelated = block('Figure 1. Other column', 70, 123, 130);
    const caption = block('Figure 2. Wetland observations', 252, 128, 170);
    const note = block('Field results', 270, 10, 145);
    assert.equal(findCaptionForImage(image, [heading, unrelated]), null);
    assert.equal(findCaptionForImage(image, [heading, unrelated, caption, note]), caption.text);
    assert.equal(findCaptionForImage(image, [note]), note.text);
});
