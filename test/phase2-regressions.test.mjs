import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPageProfile, decidePageRouting } from '../src/extract/router.mjs';
import { buildTextBlocks } from '../src/extract/text.mjs';
import { extractVectorTables } from '../src/extract/vector-lattice-tables.mjs';

test('Phase 2: full-page scan with 1-10 native words (page number/watermark) routes to page_ocr', () => {
    const viewport = { width: 612, height: 792, rotation: 0 };
    const bodyItems = [{ str: 'Page 1', x: 290, yTop: 760, w: 32, h: 10, bbox: { x: 290, y: 760, width: 32, height: 10 } }];
    const placements = new Map([['scan1', { x: 0, yTop: 0, w: 612, h: 792, bbox: { x: 0, y: 0, width: 612, height: 792 } }]]);
    const profile = buildPageProfile(1, bodyItems, [], placements, viewport, [], 0, {
        rasterCoverage: { value: 0.98, precision: 'approximate' },
        vectorPaintCount: 0,
        vectorCoverage: { value: 0, precision: 'exact' },
        uncertain: false,
        warnings: [],
    });
    const routing = decidePageRouting(profile);
    assert.equal(routing.routingMode, 'page_ocr');
    assert.equal(routing.extractionMode, 'ocr');
});

test('Phase 2: CJK paragraphs are counted accurately instead of collapsing to 1 word', () => {
    const viewport = { width: 595, height: 842, rotation: 0 };
    const bodyItems = [{ str: '這是一段完整的中文測試段落用來驗證路由器字數計算是否正確避免誤判為掃描頁', x: 40, yTop: 100, w: 400, h: 12 }];
    const profile = buildPageProfile(1, bodyItems, [], new Map(), viewport, [], 0);
    assert.ok(profile.wordCount >= 15, `expected CJK wordCount >= 15, got ${profile.wordCount}`);
});

test('Phase 2: lattice empty-row pruning preserves rowSpan and merges currency-only columns', () => {
    const viewport = { width: 600, height: 800 };
    // Full 4-row x 3-col ruled lattice where col 1 is '$' and col 2 is numbers, and row 2 is empty inside a rowSpan=3 cell in col 0
    const xs = [40, 200, 230, 340];
    const ys = [100, 130, 160, 190, 220];
    const vectors = [];
    // Horizontal lines (omit y=160 & y=190 in col 0 so col 0 spans rows 1..3)
    vectors.push([xs[0], ys[0], xs[3], ys[0], true, false]);
    vectors.push([xs[0], ys[1], xs[3], ys[1], true, false]);
    vectors.push([xs[1], ys[2], xs[3], ys[2], true, false]);
    vectors.push([xs[1], ys[3], xs[3], ys[3], true, false]);
    vectors.push([xs[0], ys[4], xs[3], ys[4], true, false]);
    // Vertical lines
    for (const x of xs) vectors.push([x, ys[0], x, ys[4], true, false]);
    const mk = (str, x, yTop) => ({ str, x, yTop, w: str.length * 6, h: 10, bbox: { x, y: yTop, width: str.length * 6, height: 10 } });
    const items = [
        mk('Line Item', 50, 110), mk('FY24', 245, 110),
        mk('Net Income', 50, 140), mk('$', 208, 140), mk('88,136', 245, 140),
        // row 2 (y=160..190) intentionally empty!
        mk('$', 208, 200), mk('72,361', 245, 200),
    ];
    const res = extractVectorTables(vectors, items, viewport, () => []);
    assert.equal(res.tables.length, 1);
    const table = res.tables[0];
    assert.equal(table.rows[1][1], '$ 88,136', `expected merged currency cell, got ${JSON.stringify(table.rows)}`);
    assert.equal(table.rows[2][1], '$ 72,361');
    assert.equal(table.cells[1][0].rowSpan, 2, `expected rowSpan=2 after pruning empty middle row, got ${table.cells[1][0].rowSpan}`);
});

test('Phase 2: in-column heading does not horizontally slice adjacent multi-column body text', () => {
    const viewport = { width: 600, height: 800 };
    const mk = (str, x, yTop, w = 220, h = 10) => ({ str, x, yTop, w, h, bbox: { x, y: yTop, width: w, height: h } });
    const items = [
        mk('Left column paragraph one line one', 40, 100),
        mk('Left column paragraph one line two', 40, 114),
        mk('Left column paragraph one line three', 40, 128),
        mk('Left column paragraph one line four', 40, 142),
        mk('Right column intro line one', 320, 100),
        mk('2. Related Work', 320, 120, 130, 18),
        mk('Right column section body line one', 320, 145),
    ];
    const layout = buildTextBlocks(items, viewport);
    const leftIdx = layout.blocks.findIndex(b => b.text.includes('Left column paragraph one line four'));
    const rightHeadingIdx = layout.blocks.findIndex(b => b.text.includes('2. Related Work'));
    assert.ok(leftIdx >= 0 && rightHeadingIdx >= 0);
    assert.ok(leftIdx < rightHeadingIdx, `left column (${leftIdx}) should finish before right-column heading (${rightHeadingIdx})`);
});
