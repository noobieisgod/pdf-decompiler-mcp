import { normalizeBBox, unionBBoxes } from '../model/geometry.mjs';
export { extractVectorTables, VECTOR_TABLE_LIMITS } from './vector-lattice-tables.mjs';

const NUMBER = /^[+−-]?\(?\p{Sc}?\d[.,\d]*[%‰)]?$/u;
const width = box => box[2] - box[0];
const height = box => box[3] - box[1];
const centerX = box => (box[0] + box[2]) / 2;
const centerY = box => (box[1] + box[3]) / 2;
const near = (a, b) => Math.abs(a - b) < 1;
const edges = (values, tolerance = 1) => values.sort((a, b) => a - b)
    .filter((value, index) => index === 0 || value - values[index - 1] >= tolerance);
const bbox = ([x, y, right, bottom]) => ({ x, y, width: right - x, height: bottom - y });

function sameCharacters(items, cells) {
    // Require both native engines to account for the same non-whitespace characters before replacing text.
    const counts = new Map();
    const characters = values => values.join('').normalize('NFC').replace(/\s/gu, '');
    for (const char of characters(items.map(item => item.str))) counts.set(char, (counts.get(char) || 0) + 1);
    for (const char of characters(cells.flat().map(cell => cell.text))) {
        const count = counts.get(char);
        if (!count) return false;
        if (count === 1) counts.delete(char);
        else counts.set(char, count - 1);
    }
    return counts.size === 0;
}

function readBands(bands, { vectors, words }, items, viewport) {
    bands.sort((a, b) => a[1] - b[1]);
    const [left, firstBandTop, right] = bands[0];
    const finalBandBottom = bands.at(-1)[3];
    const horizontal = vectors.filter(box => height(box) < 1.2 && width(box) >= (right - left) / 5
        && box[0] >= left - 1 && box[2] <= right + 1);
    const fullY = edges(horizontal.filter(box => near(box[0], left) && near(box[2], right)).map(centerY));
    const [top, bodyTop] = fullY.filter(y => y <= firstBandTop + 1).slice(-2);
    const bottom = fullY.find(y => y >= finalBandBottom - 1);
    if (top === undefined || bodyTop === undefined || bottom === undefined
        || fullY.some(y => y > bodyTop + 1 && y < bottom - 1)) return null;
    const rules = vectors.filter(box => width(box) < 1.2 && height(box) > 5 && box[0] > left + 1 && box[2] < right - 1
        && box[3] >= bodyTop - 1 && box[1] < bodyTop - 2 && box[1] >= top - 1);
    const columns = edges([left, right, ...rules.map(centerX)]);
    if (columns.length < 7 || columns.some((edge, i) => i && edge - columns[i - 1] < 7)) return null;
    const region = normalizeBBox(bbox([left, top, right, bottom]), viewport.width, viewport.height);
    if (!region) return null;
    const consumed = items.filter(item => item.bbox && item.x + item.w / 2 > left && item.x + item.w / 2 < right
        && item.yTop + item.h / 2 > top && item.yTop + item.h / 2 < bottom);
    const gridWords = words.filter(({ box, baseline }) => box[0] >= left - 1 && box[2] <= right + 1 && baseline > top && baseline < bottom);
    const headerY = edges([top, bodyTop, ...horizontal.map(centerY).filter(y => y > top + 1 && y < bodyTop - 1)]);
    const bodyY = edges([bodyTop, bottom, ...bands.flatMap(box => [box[1], box[3]]).filter(y => y > bodyTop + 1 && y < bottom - 1)]);
    const columnFor = (word, stops = columns) => stops.findIndex(edge => edge > centerX(word.box)) - 1;
    const makeRow = (rowWords, stops = columns) => {
        const cells = stops.slice(1).map(() => []);
        for (const word of rowWords) cells[columnFor(word, stops)]?.push(word);
        const row = Array.from({ length: columns.length - 1 }, () => ({ text: '', bbox: null }));
        for (const [i, cell] of cells.entries()) {
            if (!cell.length) continue;
            const start = stops === columns ? i : columns.indexOf(stops[i]);
            const columnSpan = stops === columns ? 1 : columns.indexOf(stops[i + 1]) - start;
            const text = cell.sort((a, b) => Math.abs(centerY(a.box) - centerY(b.box)) > Math.min(height(a.box), height(b.box)) * 0.75
                ? a.baseline - b.baseline : a.box[0] - b.box[0]).map(word => word.text).join(' ');
            row[start] = { text, bbox: unionBBoxes(cell.map(word => bbox(word.box))), columnSpan };
        }
        return row;
    };
    const headers = headerY.slice(1).map((y, i) => {
        const y0 = headerY[i];
        const center = (y0 + y) / 2;
        const stops = columns.filter((edge, index) => index === 0 || index === columns.length - 1
            || rules.some(rule => near(centerX(rule), edge) && rule[1] <= center && rule[3] >= center));
        return makeRow(gridWords.filter(word => word.baseline > y0 && word.baseline <= y), stops);
    });
    const body = bodyY.slice(1).flatMap((y, i) => {
        const bandWords = gridWords.filter(word => word.baseline > bodyTop && centerY(word.box) > bodyY[i] && centerY(word.box) <= y);
        const numeric = bandWords.filter(word => NUMBER.test(word.text));
        const anchors = edges([...new Set(numeric.map(word => word.baseline))].filter(baseline => {
            const slots = new Set(numeric.filter(word => Math.abs(word.baseline - baseline) < 3).map(word => columnFor(word)));
            return slots.size >= 4 || (slots.has(0) && slots.has(columns.length - 2));
        }), 3);
        for (const word of bandWords) {
            if (!word.text.endsWith(':') || numeric.some(value => Math.abs(value.baseline - word.baseline) < 3)) continue;
            if (bandWords.every(value => Math.abs(value.baseline - word.baseline) >= 3 || columnFor(value) === columnFor(word))) anchors.push(word.baseline);
        }
        anchors.sort((a, b) => a - b);
        const parts = anchors.length ? anchors.map(() => []) : [[]];
        for (const word of bandWords) {
            const closest = anchors.reduce((best, baseline, index) =>
                Math.abs(baseline - word.baseline) < Math.abs(anchors[best] - word.baseline) ? index : best, 0);
            parts[closest].push(word);
        }
        return parts.filter(part => part.length).map(part => makeRow(part));
    });
    if (body.filter(row => row.filter(cell => NUMBER.test(cell.text)).length >= 4).length < 6) return null;
    const headerRows = headers.filter(row => row.some(cell => cell.text));
    const cells = [...headerRows, ...body];
    if (cells.some(row => row.some(cell => cell.text && !normalizeBBox(cell.bbox, viewport.width, viewport.height)))) return null;
    if (!sameCharacters(consumed, cells)) return null;
    return { consumed, table: { rows: cells.map(row => row.map(cell => cell.text)), cells, headerRows: headerRows.length,
        bbox: region, yTop: region.y, yBottom: region.y + region.height } };
}

function selectBands(vectors, pageWidth) {
    const groups = new Map();
    for (const band of vectors) {
        if (width(band) < pageWidth / 3 || height(band) < 4 || height(band) > 40) continue;
        const key = `${Math.round(band[0])}:${Math.round(band[2])}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(band);
    }
    return [...groups.values()].filter(bands => bands.length >= 4);
}

export function recoverVectorTable(items, viewport, current, readEvidence) {
    if (!readEvidence || current.spreadBoundary || items.length < 32 || items.length > 6000) return current;
    if (current.tables.length === 1 && current.tables[0].rows.length > 2
        && current.nonTableItems.filter(item => NUMBER.test(item.str.trim())).length < 12) return current;
    let numbers = 0;
    for (const item of items) {
        if (NUMBER.test(item.str.trim()) && ++numbers >= 32) break;
    }
    if (numbers < 32) return current;
    let evidence;
    try {
        evidence = readEvidence(vectors => selectBands(vectors, viewport.width));
    } catch {
        return current;
    }
    if (!evidence) return current;
    for (const bands of evidence.bands) {
        const recovered = readBands(bands, evidence, items, viewport);
        if (!recovered) continue;
        const { table, consumed } = recovered;
        const intersects = (box, region) => box && box.x < region.x + region.width && box.x + box.width > region.x
            && box.y < region.y + region.height && box.y + box.height > region.y;
        const overlaps = current.tables.filter(fragment => intersects(fragment.bbox, table.bbox));
        if (overlaps.some(({ bbox: box }) => box.x < table.bbox.x - 1 || box.y < table.bbox.y - 1
            || box.x + box.width > table.bbox.x + table.bbox.width + 1 || box.y + box.height > table.yBottom + 1)) continue;
        if (overlaps.reduce((count, fragment) => count + fragment.rows.length, 0) >= table.rows.length) continue;
        const used = new Set(consumed);
        const tables = [...current.tables.filter(fragment => !overlaps.includes(fragment)), table].sort((a, b) => a.yTop - b.yTop);
        return { tables, nonTableItems: current.nonTableItems.filter(item => !used.has(item)) };
    }
    return current;
}
