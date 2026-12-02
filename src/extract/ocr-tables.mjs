import { unionBBoxes } from '../model/geometry.mjs';
import { OCR_LOW_CONFIDENCE_THRESHOLD, OCR_MIN_MEAN_CONFIDENCE } from '../config/constants.mjs';
import { joinOcrWords, ocrTextLooksGood, runTesseractOcr } from './ocr.mjs';
import { extractRasterRuleVectors } from './raster-rules.mjs';
import { normalizeTableRows } from './tables.mjs';
import { extractVectorTables } from './vector-table.mjs';
import { createCanvas, fillCanvasWhite } from '../pdf/canvas.mjs';

const MAX_RULES = 64;
const MIN_RULE_LENGTH = 0.075;
const ENDPOINT_TOLERANCE = 3;
const MAX_RULE_THICKNESS = 5;
const MIN_WORD_OVERLAP = 0.8;
const MIN_CELL_PIXELS = 8;
const NUMERIC_CELL = /^(?:[+−-]?\(?[$€£¥]?\p{Nd}+(?:[.,]\p{Nd}+)*[.,]?(?:[%‰]|\))?|N[/.]?M\.?|N\/A|[—–-])$/iu;
const MIN_FINANCIAL_ROWS = 4;
const FINANCIAL_COLUMN_TOLERANCE = 5;

function hasUncertainNumber(words) {
    return words.some(word => /\p{Nd}/u.test(word.text) && word.confidence < OCR_MIN_MEAN_CONFIDENCE);
}

function scanRules(along, across, isDark) {
    const rules = [];
    let previous = [];
    for (let axis = 0; axis < along; axis++) {
        const current = [];
        let start = 0;
        for (let point = 0; point <= across; point++) {
            if (point < across && isDark(axis, point)) continue;
            if (point - start >= across * MIN_RULE_LENGTH) {
                const neighbor = previous.find(rule => Math.abs(rule.start - start) <= 2 && Math.abs(rule.end - point) <= 2);
                const rule = neighbor ?? { first: axis, last: axis, start, end: point };
                if (!neighbor) rules.push(rule);
                rule.last = axis;
                current.push(rule);
            }
            start = point + 1;
        }
        previous = current;
        if (rules.length > MAX_RULES) return [];
    }
    return rules.filter(rule => rule.last - rule.first < MAX_RULE_THICKNESS)
        .map(rule => ({ axis: (rule.first + rule.last) / 2, start: rule.start, end: rule.end }));
}

function hasIntersection(horizontal, vertical) {
    return horizontal.axis >= vertical.start - ENDPOINT_TOLERANCE && horizontal.axis <= vertical.end + ENDPOINT_TOLERANCE
        && vertical.axis >= horizontal.start - ENDPOINT_TOLERANCE && vertical.axis <= horizontal.end + ENDPOINT_TOLERANCE;
}

function findGrids(canvas, darkThreshold = 384) {
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    const dark = (x, y) => {
        const offset = (y * width + x) * 4;
        return pixels[offset] + pixels[offset + 1] + pixels[offset + 2] < darkThreshold;
    };
    const horizontal = scanRules(height, width, (y, x) => dark(x, y));
    if (horizontal.length < 3) return [];
    const vertical = scanRules(width, height, dark);
    if (vertical.length < 3) return [];
    const supports = horizontal.map(rule => vertical.filter(candidate => hasIntersection(rule, candidate)));
    const candidates = [];
    for (let top = 0; top < horizontal.length - 2; top++) {
        for (let bottom = top + 2; bottom < horizontal.length; bottom++) {
            const columns = supports[top].filter(rule => hasIntersection(horizontal[bottom], rule));
            if (columns.length < 3 || columns.some((rule, index) => index && rule.axis - columns[index - 1].axis < MIN_CELL_PIXELS)) continue;
            const rows = horizontal.slice(top, bottom + 1).filter(rule => columns.every(column => hasIntersection(rule, column)));
            if (rows.length >= 3 && rows.every((rule, index) => !index || rule.axis - rows[index - 1].axis >= MIN_CELL_PIXELS)) {
                candidates.push({ rows: rows.map(rule => rule.axis), columns: columns.map(rule => rule.axis) });
            }
        }
    }
    return candidates.sort((a, b) => b.rows.length * b.columns.length - a.rows.length * a.columns.length
        || a.rows[0] - b.rows[0] || a.columns[0] - b.columns[0]);
}

function readGrid({ rows, columns }, words, scaleX, scaleY, allowSparse = false) {
    const left = columns[0];
    const top = rows[0];
    const right = columns.at(-1);
    const bottom = rows.at(-1);
    const cellWords = Array.from({ length: rows.length - 1 }, () => Array.from({ length: columns.length - 1 }, () => []));
    const used = [];
    for (const word of words) {
        if (!word.bbox) continue;
        const { x, y, width, height } = word.bbox;
        const cx = (x + width / 2) * scaleX;
        const cy = (y + height / 2) * scaleY;
        if (cx <= left || cx >= right || cy <= top || cy >= bottom) continue;
        const row = rows.findIndex(line => line > cy) - 1;
        const column = columns.findIndex(line => line > cx) - 1;
        const overlapX = Math.min(columns[column + 1], (x + width) * scaleX) - Math.max(columns[column], x * scaleX);
        const overlapY = Math.min(rows[row + 1], (y + height) * scaleY) - Math.max(rows[row], y * scaleY);
        if (overlapX < width * scaleX * MIN_WORD_OVERLAP || overlapY < height * scaleY * MIN_WORD_OVERLAP) return null;
        cellWords[row][column].push(word);
        used.push(word);
    }
    const populatedRows = cellWords.filter(row => row.some(cell => cell.length));
    const populatedColumns = columns.slice(1).filter((_, index) => cellWords.some(row => row[index].length));
    const occupied = cellWords.flat().filter(cell => cell.length).length;
    if (!allowSparse && (populatedRows.length < 2 || populatedColumns.length < 2 || occupied * 2 < cellWords.length * cellWords[0].length)) return null;
    const cells = cellWords.map((row, rowIndex) => row.map((cell, columnIndex) => ({
        text: cell.sort((a, b) => a.sourceIndex - b.sourceIndex).map(word => word.text).join(' '),
        bbox: {
            x: columns[columnIndex] / scaleX,
            y: rows[rowIndex] / scaleY,
            width: (columns[columnIndex + 1] - columns[columnIndex]) / scaleX,
            height: (rows[rowIndex + 1] - rows[rowIndex]) / scaleY,
        },
    })));
    return { used, cellWords, table: { bbox: { x: left / scaleX, y: top / scaleY, width: (right - left) / scaleX, height: (bottom - top) / scaleY },
        rows: cells.map(row => row.map(cell => cell.text)), cells, lowConfidence: hasUncertainNumber(used) } };
}

function hasUncertainGridNumber(words) {
    return hasUncertainNumber(words) || words.some(word => word.confidence < 90
        && /^[+−(\p{Nd}-][^\p{L}]*\p{Nd}/u.test(word.text) && !NUMERIC_CELL.test(word.text));
}

function hasNumericGrid(rows) {
    return rows.filter(row => row.filter(value => /\p{Nd}/u.test(value) && NUMERIC_CELL.test(value)).length >= 2).length >= 3;
}

function differsByUnreadDigit(original, candidate) {
    if (NUMERIC_CELL.test(original) || !NUMERIC_CELL.test(candidate)) return false;
    const prior = [...original];
    const next = [...candidate];
    if (prior.length !== next.length) return false;
    const mismatches = prior.flatMap((char, index) => char === next[index] ? [] : [index]);
    if (mismatches.length !== 1) return false;
    const [index] = mismatches;
    return !/[\p{Nd}+−.,()%‰-]/u.test(prior[index]) && /\p{Nd}/u.test(next[index]);
}

async function confirmGridNumber(crop, clip, bounds, word, { dpi, pageNum, languages, deadline }) {
    if (Date.now() >= deadline) return false;
    const sx = crop.width / clip.width;
    const sy = crop.height / clip.height;
    const x = Math.ceil((bounds.x - clip.x) * sx) + 2;
    const y = Math.ceil((bounds.y - clip.y) * sy) + 2;
    const width = Math.floor(bounds.width * sx) - 4;
    const height = Math.floor(bounds.height * sy) - 4;
    if (width < MIN_CELL_PIXELS || height < MIN_CELL_PIXELS) return false;
    const line = createCanvas(width + 16, height + 16);
    fillCanvasWhite(line).drawImage(crop, x, y, width, height, 8, 8, width, height);
    const result = await runTesseractOcr(await line.encode('png'), pageNum, { dpi, singleLine: true }, languages, deadline);
    return result.words?.length === 1 && result.words[0].text === word.text
        && result.words[0].confidence >= OCR_LOW_CONFIDENCE_THRESHOLD && result.words[0].confidence > word.confidence;
}

export async function retryRuledGrid(canvas, geometry, ocr, { renderCrop, pageNum, dpi, languages, deadline }) {
    if (Date.now() >= deadline) return null;
    const scaleX = canvas.width / geometry.pageWidth;
    const scaleY = canvas.height / geometry.pageHeight;
    const wideGrid = grid => grid.rows.length >= 5 && grid.columns.length >= 4;
    const candidates = findGrids(canvas, 630).filter(wideGrid);
    for (const grid of candidates.length ? candidates : findGrids(canvas, 675).filter(wideGrid)) {
        const original = readGrid(grid, ocr.words, scaleX, scaleY, true);
        if (!original) continue;
        const usableOriginal = hasNumericGrid(original.table.rows);
        const uncertainOriginal = hasUncertainGridNumber(original.used);
        if (usableOriginal && !uncertainOriginal && original.table.rows.every(row => row.every(Boolean))) return { grid, ...original };
        const fallback = usableOriginal ? { grid, ...original, table: { ...original.table, lowConfidence: true } } : null;
        const bounds = original.table.bbox;
        const x = Math.max(0, bounds.x - 8 / scaleX);
        const y = Math.max(0, bounds.y - 8 / scaleY);
        const clip = { x, y, width: Math.min(geometry.pageWidth, bounds.x + bounds.width + 8 / scaleX) - x,
            height: Math.min(geometry.pageHeight, bounds.y + bounds.height + 8 / scaleY) - y };
        const crop = await renderCrop(clip);
        if (!crop) return fallback;
        const result = await runTesseractOcr(await crop.encode('png'), pageNum, {
            pixelWidth: crop.width, pixelHeight: crop.height, pageWidth: clip.width, pageHeight: clip.height, dpi,
        }, languages, deadline);
        if (result.correctedRotation || (!result.ok && (!result.confidence?.ok || !ocrTextLooksGood(result.text, true).ok))) return fallback;
        for (const word of result.words) {
            word.bbox.x += clip.x;
            word.bbox.y += clip.y;
        }
        const positioned = readGrid(grid, result.words, scaleX, scaleY);
        if (!positioned || !hasNumericGrid(positioned.table.rows)) return fallback;
        let lowConfidence = false;
        let uncertainCell = null;
        const cells = original.table.cells.map((row, rowIndex) => row.map((cell, columnIndex) => {
            const prior = original.cellWords[rowIndex][columnIndex];
            const words = positioned.cellWords[rowIndex][columnIndex];
            const replacement = positioned.table.cells[rowIndex][columnIndex];
            if ((!cell.text && replacement.text && words.every(word => word.confidence >= OCR_MIN_MEAN_CONFIDENCE))
                || (hasUncertainGridNumber(prior) && !hasUncertainNumber(words) && NUMERIC_CELL.test(replacement.text))) {
                return replacement;
            }
            if (!uncertainCell && prior.length === 1 && words.length === 1 && hasUncertainGridNumber(prior)
                && differsByUnreadDigit(cell.text, replacement.text)) {
                uncertainCell = { rowIndex, columnIndex, replacement, word: words[0] };
            }
            lowConfidence ||= hasUncertainGridNumber(prior);
            return cell;
        }));
        if (uncertainCell && await confirmGridNumber(crop, clip, uncertainCell.replacement.bbox, uncertainCell.word,
            { dpi, pageNum, languages, deadline }).catch(() => false)) {
            cells[uncertainCell.rowIndex][uncertainCell.columnIndex] = uncertainCell.replacement;
        }
        return { grid, used: original.used, table: { ...original.table, cells, rows: cells.map(row => row.map(cell => cell.text)), lowConfidence } };
    }
    return null;
}

function makeCell(words) {
    return { text: words.map(word => word.text).join(' '), bbox: unionBBoxes(words.map(word => word.bbox)) };
}

export async function retryBorderlessSigns(ocr, geometry, { renderCrop, pageNum, dpi, languages, deadline }) {
    const weak = ocr.words.filter(word => word.bbox && word.confidence < OCR_LOW_CONFIDENCE_THRESHOLD
        && /^\p{Nd}/u.test(word.text) && NUMERIC_CELL.test(word.text));
    if (!weak.length || Date.now() >= deadline) return;
    for (const table of ocr.tables ?? []) {
        if (!table.headerRows || !table.lowConfidence) continue;
        const cells = table.cells.slice(table.headerRows).flat().filter(cell => cell.bbox && weak.some(word => word.text === cell.text
            && Math.abs(word.bbox.x - cell.bbox.x) < 0.01 && Math.abs(word.bbox.y - cell.bbox.y) < 0.01
            && Math.abs(word.bbox.width - cell.bbox.width) < 0.01 && Math.abs(word.bbox.height - cell.bbox.height) < 0.01));
        if (!cells.length) continue;
        const box = table.bbox;
        const x = Math.max(0, box.x - 8);
        const y = Math.max(0, box.y - 8);
        const width = Math.min(geometry.pageWidth, box.x + box.width + 8) - x;
        const height = Math.min(geometry.pageHeight, box.y + box.height + 8) - y;
        const raster = await renderCrop({ x, y, width, height });
        const retry = await runTesseractOcr(await raster.encode('png'), pageNum, {
            pageWidth: width, pageHeight: height, pixelWidth: raster.width, pixelHeight: raster.height, dpi,
        }, languages, deadline);
        if (!retry.ok || retry.correctedRotation) return;
        for (const cell of cells) {
            const matches = retry.words.filter(word => /^[+−-]/u.test(word.text) && word.text.slice(1) === cell.text
                && word.confidence >= 90
                && Math.abs(word.bbox.x + x + word.bbox.width - cell.bbox.x - cell.bbox.width) <= FINANCIAL_COLUMN_TOLERANCE
                && Math.abs(word.bbox.y + y + word.bbox.height / 2 - cell.bbox.y - cell.bbox.height / 2) <= 4);
            if (matches.length !== 1) continue;
            const [word] = matches;
            cell.text = word.text;
            cell.bbox = unionBBoxes([cell.bbox, { ...word.bbox, x: word.bbox.x + x, y: word.bbox.y + y }]);
        }
        table.rows = table.cells.map(row => row.map(cell => cell.text));
        return;
    }
}

function parseFinancialLine(words) {
    const boundary = words.findLastIndex(word => !NUMERIC_CELL.test(word.text));
    if (boundary < 0 || words.length - boundary - 1 < 3) return null;
    const label = words.slice(0, boundary + 1);
    if (!label.some(word => /\p{L}/u.test(word.text))) return null;
    const values = words.slice(boundary + 1);
    if (values.filter(word => /\p{Nd}/u.test(word.text)).length < 3) return null;
    if (values[0].bbox.x - label.at(-1).bbox.x - label.at(-1).bbox.width < 12) return null;
    return { words, cells: [label, ...values.map(word => [word])], y: words[0].bbox.y,
        labelX: words[0].bbox.x, right: values.map(({ bbox }) => bbox.x + bbox.width) };
}

function financialHeader(line, row) {
    if (!line || line.length < row.cells.length || row.y - line[0].bbox.y > Math.max(24, row.words[0].bbox.height * 4)
        || !/\p{L}/u.test(line[0].text)) return null;
    if (Math.abs(line[0].bbox.x - row.labelX) > FINANCIAL_COLUMN_TOLERANCE) return null;
    const labelEnd = row.cells[0].at(-1).bbox;
    const edges = [labelEnd.x + labelEnd.width, ...row.right];
    const cells = edges.map(() => []);
    for (const word of line) {
        const { x, width, height } = word.bbox;
        const center = x + width / 2;
        const column = edges.findIndex((right, index) => center <= right + FINANCIAL_COLUMN_TOLERANCE
            || (index === edges.length - 1 && x < right && center <= right + height));
        if (column < 0) return null;
        cells[column].push(word);
    }
    return cells.every(cell => cell.length) ? cells : null;
}

function matchesLabelStart(word, anchor) {
    return Math.abs(word.bbox.x - anchor.labelX) <= Math.max(FINANCIAL_COLUMN_TOLERANCE, anchor.words[0].bbox.height);
}

function alignFinancialLine(words, anchor) {
    const cutoff = anchor.cells[1][0].bbox.x - 20;
    const label = words.filter(word => word.bbox.x + word.bbox.width < cutoff);
    if (!label.length || !label.some(word => /\p{L}/u.test(word.text))) return null;
    if (!matchesLabelStart(label[0], anchor)) return null;
    const values = anchor.right.map(() => []);
    const boundaries = anchor.right.slice(0, -1).map((right, index) => (right + anchor.right[index + 1]) / 2);
    for (const word of words.slice(label.length)) {
        const right = word.bbox.x + word.bbox.width;
        const index = boundaries.findIndex(boundary => right < boundary);
        values[index < 0 ? values.length - 1 : index].push(word);
    }
    if (values.some((cell, index) => !cell.length || Math.abs(cell.at(-1).bbox.x + cell.at(-1).bbox.width - anchor.right[index]) > FINANCIAL_COLUMN_TOLERANCE)) return null;
    if (values.filter(cell => cell.some(word => /\p{Nd}/u.test(word.text) && NUMERIC_CELL.test(word.text))).length < 3) return null;
    return { words, cells: [label, ...values], y: label[0].bbox.y };
}

function readFinancialTables(lines) {
    lines.forEach(line => line.sort((a, b) => a.bbox.x - b.bbox.x));
    lines.sort((a, b) => a[0].bbox.y - b[0].bbox.y);
    const parsed = lines.map(parseFinancialLine);
    const found = [];
    for (let start = 0; start < parsed.length; start++) {
        const row = parsed[start];
        if (!row) continue;
        const headerLine = lines[start - 1];
        const header = financialHeader(headerLine, row);
        const maxGap = header ? Math.max(27, (row.y - headerLine[0].bbox.y) * 1.25) : 27;
        const aligned = [row];
        let ambiguousRows = 0;
        let end = start + 1;
        for (; end < parsed.length; end++) {
            const current = parsed[end];
            const exactColumns = current && current.right.length === row.right.length
                && matchesLabelStart(current.words[0], row)
                && current.right.every((right, index) => Math.abs(right - row.right[index]) <= FINANCIAL_COLUMN_TOLERANCE);
            const next = exactColumns ? current : alignFinancialLine(lines[end], row);
            if (!next || next.y - aligned.at(-1).y > maxGap || next.y - aligned.at(-1).y < 3) break;
            if (!exactColumns) ambiguousRows += 1;
            aligned.push(next);
        }
        if (aligned.length < MIN_FINANCIAL_ROWS || aligned.length - ambiguousRows < MIN_FINANCIAL_ROWS - 1) continue;
        const body = aligned.map(item => item.cells);
        const continuation = lines[end];
        const last = aligned.at(-1);
        if (continuation && !parsed[end] && continuation[0].block === last.words[0].block && continuation[0].paragraph === last.words[0].paragraph
            && continuation[0].bbox.y - last.y <= 10 && Math.abs(continuation[0].bbox.x - last.labelX) <= FINANCIAL_COLUMN_TOLERANCE
            && continuation.at(-1).bbox.x + continuation.at(-1).bbox.width < last.cells[1][0].bbox.x - 12) body.at(-1)[0].push(...continuation);
        const all = header ? [header, ...body] : body;
        const cells = all.map(line => line.map(makeCell));
        const bbox = unionBBoxes(cells.flat().map(cell => cell.bbox));
        const used = all.flat(2);
        if (bbox) found.push({ used, table: { bbox, rows: cells.map(line => line.map(cell => cell.text)), cells,
            headerRows: Number(Boolean(header)), lowConfidence: ambiguousRows > 0 || hasUncertainNumber(used) } });
        start = end - 1;
    }
    return found;
}

function groupByRowCenter(words) {
    const center = ({ bbox }) => bbox.y + bbox.height / 2;
    const rows = [];
    for (const word of words.sort((a, b) => center(a) - center(b))) {
        const row = rows.at(-1);
        if (row && center(word) - center(row[0]) <= 4) row.push(word);
        else rows.push([word]);
    }
    return rows;
}

export function extractScannedTables(canvas, geometry, ocr, refined = null) {
    if (!ocr.ok && (!ocr.confidence?.ok || !ocrTextLooksGood(ocr.text, true).ok)) return ocr;
    const used = new Set(refined?.used);
    const tables = refined ? [refined.table] : [];
    const accepted = refined ? [refined.grid] : [];
    for (const grid of ocr.ok ? findGrids(canvas) : []) {
        if (accepted.some(other => grid.columns[0] < other.columns.at(-1) && grid.columns.at(-1) > other.columns[0]
            && grid.rows[0] < other.rows.at(-1) && grid.rows.at(-1) > other.rows[0])) continue;
        const result = readGrid(grid, ocr.words, canvas.width / geometry.pageWidth, canvas.height / geometry.pageHeight);
        if (!result) continue;
        accepted.push(grid);
        tables.push(result.table);
        result.used.forEach(word => used.add(word));
    }
    let reliableWords = 0;
    const remaining = () => ocr.words.filter(word => word.bbox && !used.has(word));
    const lines = [...Map.groupBy(remaining(), word => `${word.block}:${word.paragraph}:${word.line}`).values()];
    for (const read of [() => readFinancialTables(lines), () => readFinancialTables(groupByRowCenter(remaining()))]) {
        for (const result of read()) {
            if (tables.some(table => {
                const { x, y, width, height } = result.table.bbox;
                const box = table.bbox;
                return x < box.x + box.width && x + width > box.x && y < box.y + box.height && y + height > box.y;
            })) continue;
            tables.push(result.table);
            result.used.forEach(word => used.add(word));
            if (result.table.headerRows && !result.table.lowConfidence) reliableWords += result.used.length;
        }
    }
    // Fallback to generalized raster-rule lattice/booktabs reconstruction when
    // strict full-grid and financial heuristics find no tables on an accepted OCR page.
    if (!tables.length && ocr.ok) {
        const restWords = remaining();
        if (restWords.length >= 4) {
            const vectors = extractRasterRuleVectors(canvas, geometry);
            if (vectors.length >= 2) {
                const wordItems = restWords.map(word => ({
                    str: word.text,
                    x: word.bbox.x,
                    yTop: word.bbox.y,
                    w: word.bbox.width,
                    h: word.bbox.height,
                    bbox: word.bbox,
                    _ocrWord: word,
                }));
                let vecResult = null;
                try {
                    vecResult = extractVectorTables(vectors, wordItems, { width: geometry.pageWidth, height: geometry.pageHeight, rotation: 0 });
                } catch {
                    vecResult = null;
                }
                if (vecResult?.tables?.length) {
                    const nonTableSet = new Set(vecResult.nonTableItems);
                    const consumedItems = wordItems.filter(item => !nonTableSet.has(item));
                    for (const item of consumedItems) used.add(item._ocrWord);
                    for (const vt of vecResult.tables) {
                        const tb = vt.bbox;
                        const tableWords = (tb
                            ? consumedItems.filter(item => {
                                const cx = item.x + item.w / 2;
                                const cy = item.yTop + item.h / 2;
                                return cx >= tb.x - 4 && cx <= tb.x + tb.width + 4 && cy >= tb.y - 4 && cy <= tb.y + tb.height + 4;
                            })
                            : consumedItems).map(item => item._ocrWord);
                        tables.push({
                            bbox: vt.bbox,
                            rows: normalizeTableRows(vt.rows),
                            cells: vt.cells || null,
                            headerRows: vt.headerRows,
                            lowConfidence: hasUncertainNumber(tableWords),
                        });
                    }
                }
            }
        }
    }
    // Reconsider prose rejection only when reliable, headed tables account for most OCR words.
    if (!tables.length || (!ocr.ok && reliableWords * 2 <= ocr.words.length)) return ocr;
    const blocks = ocr.blocks.flatMap(block => {
        const spans = block.spans.filter(word => !used.has(word));
        if (spans.length === block.spans.length) return [block];
        if (!spans.length) return [];
        const lines = Map.groupBy(spans, word => `${word.block}:${word.paragraph}:${word.line}`);
        const text = [...lines.values()].map(line => joinOcrWords(line.sort((a, b) => a.bbox.x - b.bbox.x))).join('\n');
        return [{ ...block, spans, text, bbox: unionBBoxes(spans.map(word => word.bbox), geometry.pageWidth, geometry.pageHeight) }];
    });
    return { ...ocr, ok: true, reason: null, blocks, tables: tables.sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x) };
}
