import {
    COL_X_TOLERANCE,
    MIN_COLUMN_GUTTER_PT,
    ROUTE_TABLE_LIKELIHOOD,
    TABLE_MIN_COLS,
    TABLE_MIN_COV,
    TABLE_MIN_ROWS,
} from '../config/constants.mjs';
import { groupItemsIntoRows } from './text.mjs';
import { unionBBoxes } from '../model/geometry.mjs';

function clusterAnchors(xs, tolerance = COL_X_TOLERANCE) {
    const anchors = [];
    for (const x of [...xs].sort((a, b) => a - b)) {
        const last = anchors[anchors.length - 1];
        if (last !== undefined && Math.abs(x - last) <= tolerance) {
            anchors[anchors.length - 1] = (last + x) / 2;
        } else {
            anchors.push(x);
        }
    }
    return anchors;
}

function mapRowToAnchors(row, anchors, tolerance = COL_X_TOLERANCE * 8) {
    if (!anchors.length) {
        return { filledColumns: new Set(), coverage: 0, cells: [], cellItems: [] };
    }
    const cells = new Array(anchors.length).fill('');
    const filledColumns = new Set();
    const cellItems = Array.from({ length: anchors.length }, () => []);
    let unassigned;
    for (const item of row) {
        let bestIndex = -1;
        let bestDelta = Infinity;
        for (let idx = 0; idx < anchors.length; idx += 1) {
            const delta = Math.abs(item.x - anchors[idx]);
            if (delta < bestDelta) {
                bestDelta = delta;
                bestIndex = idx;
            }
        }
        if (bestIndex === -1 || bestDelta > tolerance) {
            (unassigned ??= []).push(item);
            continue;
        }
        filledColumns.add(bestIndex);
        cells[bestIndex] = cells[bestIndex] ? `${cells[bestIndex]} ${item.str}` : item.str;
        cellItems[bestIndex].push(item);
    }
    return {
        filledColumns,
        coverage: filledColumns.size / Math.max(anchors.length, 1),
        cells,
        cellItems,
        unassigned,
    };
}

function mergeAnchors(baseAnchors, newAnchors, tolerance = COL_X_TOLERANCE * 8) {
    if (!baseAnchors.length) {
        return [...newAnchors];
    }
    const merged = [...baseAnchors];
    for (const anchor of newAnchors) {
        let matched = false;
        for (let idx = 0; idx < merged.length; idx += 1) {
            if (Math.abs(merged[idx] - anchor) <= tolerance) {
                merged[idx] = (merged[idx] + anchor) / 2;
                matched = true;
                break;
            }
        }
        if (!matched) {
            merged.push(anchor);
        }
    }
    return merged.sort((a, b) => a - b);
}

function buildRowInfo(row) {
    const sorted = [...row]
        .filter(item => item.str?.trim())
        .sort((a, b) => a.x - b.x);
    return {
        items: sorted,
        anchors: clusterAnchors(sorted.map(item => item.x)),
        yTop: sorted.length ? Math.min(...sorted.map(item => item.yTop)) : 0,
        yBottom: sorted.length ? Math.max(...sorted.map(item => item.yTop + (item.h || 12))) : 0,
    };
}

function isSentenceLine(text) {
    const line = text.trim();
    return /[.!?。！？]["'”’)]?$/u.test(line) && line.split(/\s+/).length >= 4;
}

function hasTwoProseLanes(rows) {
    const spans = rows.flatMap(row => row.items).sort((a, b) => a.x - b.x);
    let right = spans[0].x;
    let gutter;
    for (const span of spans) {
        if (span.x - right >= MIN_COLUMN_GUTTER_PT) {
            if (gutter !== undefined) return false;
            gutter = (right + span.x) / 2;
        }
        right = Math.max(right, span.x + span.w);
    }
    if (gutter === undefined) return false;

    let leftSentences = 0;
    let rightSentences = 0;
    for (const { items } of rows) {
        const split = items.findIndex(item => item.x > gutter);
        if (split === -1) continue;
        if (isSentenceLine(items.slice(0, split).map(item => item.str).join(' '))) leftSentences++;
        if (isSentenceLine(items.slice(split).map(item => item.str).join(' '))) rightSentences++;
        if (leftSentences >= 2 && rightSentences >= 2) return true;
    }
    return false;
}

export function estimateTableLikelihood(items) {
    if (items.length < TABLE_MIN_ROWS * TABLE_MIN_COLS) {
        return 0;
    }
    const rows = groupItemsIntoRows(items);
    if (rows.length < TABLE_MIN_ROWS) {
        return 0;
    }
    const anchors = clusterAnchors(rows.flatMap(row => row.map(item => item.x)));
    if (anchors.length < TABLE_MIN_COLS) {
        return 0;
    }
    const rowScores = rows.map(row => {
        return mapRowToAnchors(row, anchors).coverage;
    });
    return rowScores.reduce((sum, score) => sum + score, 0) / rowScores.length;
}

export function normalizeTableRows(rows) {
    const width = Math.max(0, ...rows.map(row => row.length));
    return rows
        .map(row => Array.from({ length: width }, (_, idx) => (row[idx] ?? '').replace(/\s+/g, ' ').trim()))
        .filter(row => row.some(Boolean));
}

export function extractStructTables(structTree, mcidMap) {
    if (!structTree) {
        return [];
    }
    function getCellText(node) {
        if (node.type === 'content') {
            return mcidMap.get(node.id)?.text ?? '';
        }
        return (node.children ?? []).map(getCellText).filter(Boolean).join(' ');
    }
    function getCellBbox(node) {
        const boxes = [];
        function collect(value) {
            if (value.type === 'content') {
                const bbox = mcidMap.get(value.id)?.bbox;
                if (bbox) boxes.push(bbox);
            }
            for (const child of value.children ?? []) collect(child);
        }
        collect(node);
        return unionBBoxes(boxes);
    }
    function getTableMcids(node, ids = new Set()) {
        if (node.type === 'content' && node.id != null) {
            ids.add(node.id);
        }
        for (const child of node.children ?? []) {
            getTableMcids(child, ids);
        }
        return ids;
    }
    const tables = [];
    function walkNode(node) {
        if (node.role === 'Table') {
            const rows = [];
            const cellRows = [];
            for (const child of node.children ?? []) {
                const trs = child.role === 'TR'
                    ? [child]
                    : ['TBody', 'THead', 'TFoot'].includes(child.role)
                        ? (child.children ?? []).filter(c => c.role === 'TR')
                        : [];
                for (const tr of trs) {
                    const cellNodes = (tr.children ?? []).filter(c => c.role === 'TD' || c.role === 'TH');
                    if (!cellNodes.length) {
                        continue;
                    }
                    const row = cellNodes.map(cell => getCellText(cell).trim());
                    if (row.some(Boolean)) {
                        rows.push(row);
                        cellRows.push(cellNodes.map((cell, columnIndex) => ({
                            text: row[columnIndex],
                            bbox: getCellBbox(cell),
                        })));
                    }
                }
            }
            if (rows.length >= TABLE_MIN_ROWS) {
                const mcids = getTableMcids(node);
                let yTop = Infinity;
                let yBottom = 0;
                for (const id of mcids) {
                    const entry = mcidMap.get(id);
                    if (entry?.yTop != null) {
                        yTop = Math.min(yTop, entry.yTop);
                        yBottom = Math.max(yBottom, entry.yTop + 12);
                    }
                }
                const bbox = unionBBoxes(cellRows.flat().map(cell => cell.bbox));
                tables.push({ rows, cells: cellRows, mcids, bbox, yTop: bbox?.y ?? (Number.isFinite(yTop) ? yTop : 0), yBottom: bbox ? bbox.y + bbox.height : (yBottom || 100) });
            }
            return;
        }
        for (const child of node.children ?? []) {
            walkNode(child);
        }
    }
    walkNode(structTree);
    return tables;
}

export function detectTables(items, viewport = null, allowSpreadPartition = true) {
    if (items.some(item => item.vertical)) {
        const result = detectTables(items.filter(item => !item.vertical), viewport, allowSpreadPartition);
        return { ...result, nonTableItems: [...result.nonTableItems, ...items.filter(item => item.vertical)] };
    }
    if (items.length === 0) {
        return { tables: [], nonTableItems: [] };
    }
    if (allowSpreadPartition && viewport?.width > viewport?.height * 1.25) {
        const middle = viewport.width / 2;
        const leftItems = items.filter(item => item.x + (item.w || 0) / 2 < middle);
        const rightItems = items.filter(item => item.x + (item.w || 0) / 2 >= middle);
        const left = detectTables(leftItems, viewport, false);
        const right = detectTables(rightItems, viewport, false);
        if (left.tables.length && right.tables.length) {
            return { tables: [...left.tables, ...right.tables], nonTableItems: [...left.nonTableItems, ...right.nonTableItems], spreadBoundary: middle };
        }
    }
    const rowInfos = groupItemsIntoRows(items).map(buildRowInfo).filter(row => row.items.length > 0);
    if (rowInfos.length < TABLE_MIN_ROWS) {
        return { tables: [], nonTableItems: items };
    }
    const tables = [];
    const nonTableItems = [];
    let rowIndex = 0;
    while (rowIndex < rowInfos.length) {
        const start = rowInfos[rowIndex];
        const numericTable = readRightAlignedTable(rowInfos, rowIndex, viewport);
        if (numericTable) {
            tables.push(numericTable.table);
            rowIndex = numericTable.end;
            continue;
        }
        if (start.anchors.length < TABLE_MIN_COLS) {
            nonTableItems.push(...start.items);
            rowIndex += 1;
            continue;
        }
        let nextIndex = rowIndex + 1;
        let tableAnchors = [...start.anchors];
        const tableRows = [start];
        while (nextIndex < rowInfos.length) {
            const candidate = rowInfos[nextIndex];
            const mapped = mapRowToAnchors(candidate.items, tableAnchors);
            const candidateHasColumns = candidate.anchors.length >= 2;
            const candidateText = candidate.items.map(item => item.str).join(' ').trim();
            const candidateLooksLikeContinuation = mapped.filledColumns.size >= 1
                && /^[a-z0-9<>=!&|()[\]{}"'.,/-]/.test(candidateText);
            const candidateLooksTableLike = candidateHasColumns && (
                mapped.filledColumns.size >= 2
                || (tableAnchors.length >= 3 && mapped.coverage >= TABLE_MIN_COV)
            )
                || (!candidateHasColumns && candidateLooksLikeContinuation);
            if (!candidateLooksTableLike) {
                break;
            }
            tableRows.push(candidate);
            tableAnchors = mergeAnchors(tableAnchors, candidate.anchors);
            nextIndex += 1;
        }
        if (tableRows.length < TABLE_MIN_ROWS) {
            nonTableItems.push(...tableRows.flatMap(row => row.items));
            rowIndex = nextIndex;
            continue;
        }
        if (tableAnchors.length < TABLE_MIN_COLS) {
            nonTableItems.push(...tableRows.flatMap(row => row.items));
            rowIndex = nextIndex;
            continue;
        }
        const mappedRows = tableRows.map(row => mapRowToAnchors(row.items, tableAnchors));
        const grid = mappedRows.map(row => row.cells);
        const populated = grid.flat().map(value => value.trim()).filter(Boolean);
        const numericRatio = populated.filter(value => /(?:^|\s)[+-]?(?:\d+[.,]?\d*|\d*\.\d+)%?(?:\s|$)/.test(value)).length / Math.max(1, populated.length);
        const sideBySideProse = populated.filter(value => NATIVE_NUMBER.test(value) && /\p{Nd}/u.test(value)).length < populated.length * 0.2
            && (tableAnchors.length === 2
                ? [0, 1].every(column => grid.filter(row => isSentenceLine(row[column])).length >= 2)
                : hasTwoProseLanes(tableRows));
        const alignedRowRatio = mappedRows.filter(row => row.filledColumns.size >= 2).length / Math.max(1, mappedRows.length);
        const tocRowRatio = grid.filter(row => {
            const joined = row.join(' ').replace(/\s+/g, ' ').trim();
            if (/^\d+(?:\.\d+)+\b/.test(joined) && /(?:^|\s)\d{2,3}\s*$/.test(joined)) return true;
            const cells = row.map(value => value.trim()).filter(Boolean);
            const label = cells.slice(0, -1).join(' ');
            return cells.length <= 3 && /^\d{1,4}$/.test(cells.at(-1)) && /\p{L}/u.test(label) && /(?:\.\s*){4}$/.test(label);
        }).length / Math.max(1, grid.length);
        const tocCellRatio = populated.filter(value => /\b\d+(?:\.\d+)+\b/.test(value)).length / Math.max(1, populated.length);
        const bulletRowRatio = grid.filter(row => /^[\s●•\u0007*-]/.test(row.find(value => value.trim()) || '')).length / Math.max(1, grid.length);
        const tableBox = unionBBoxes(tableRows.flatMap(row => row.items).map(item => item.bbox).filter(Boolean), viewport?.width, viewport?.height);
        const crossesSpread = viewport?.width > viewport?.height * 1.25 && tableBox
            && tableBox.x < viewport.width / 2 && tableBox.x + tableBox.width > viewport.width / 2;
        if (alignedRowRatio < TABLE_MIN_COV || (tableAnchors.length === 2 && numericRatio < 0.2) || sideBySideProse || tocRowRatio >= 0.5 || tocCellRatio >= 0.5 || bulletRowRatio >= 0.5 || crossesSpread) {
            nonTableItems.push(...tableRows.flatMap(row => row.items));
            rowIndex = nextIndex;
            continue;
        }
        const cells = mappedRows.map(row => row.cellItems.map((cellItems, columnIndex) => ({
            text: row.cells[columnIndex],
            bbox: unionBBoxes(cellItems.map(item => item.bbox)),
        })));
        const yTop = Math.min(...tableRows.map(row => row.yTop));
        const yBottom = Math.max(...tableRows.map(row => row.yBottom));
        tables.push({ rows: grid, cells, bbox: unionBBoxes(cells.flat().map(cell => cell.bbox)), yTop, yBottom });
        for (const row of mappedRows) {
            if (row.unassigned) nonTableItems.push(...row.unassigned);
        }
        rowIndex = nextIndex;
    }
    return {
        tables,
        nonTableItems,
    };
}

const NATIVE_NUMBER = /^(?:[+−-]?[(]?\p{Sc}?(?:\p{Nd}+(?:[.,]\p{Nd}+)*|[.,]\p{Nd}+)(?:[%‰]|[)])?|[—–-])$/u;
const MISSING_VALUE = /^N(?:[/.]?A|[/.]?M)\.?$/i;
const RIGHT_EDGE_TOLERANCE = 3;

function readRightAlignedTable(rows, start, viewport) {
    const header = rows[start].items;
    const first = rows[start + 1];
    if (!first || first.items.length < 3 || !header.some(item => /\p{L}/u.test(item.str))) return null;
    const body = first.items;
    const right = item => item.x + item.w;
    const blankLabelHeader = header.length === body.length - 1;
    if (!blankLabelHeader && (body.length !== header.length || Math.abs(header[0].x - body[0].x) > RIGHT_EDGE_TOLERANCE)) return null;
    const valueHeadings = blankLabelHeader ? header : header.slice(1);
    if (valueHeadings.some((item, index) => item.x <= right(body[index]) || item.x > right(body[index + 1]) + RIGHT_EDGE_TOLERANCE)) return null;
    const headerGap = first.yTop - rows[start].yTop;
    if (headerGap < 5 || headerGap > 55) return null;
    const grid = [blankLabelHeader ? { ...rows[start], items: [{ str: '', bbox: null }, ...header] } : rows[start]];
    let end = start + 1;
    for (; end < rows.length; end++) {
        const row = rows[end];
        const gap = row.yTop - rows[end - 1].yTop;
        const previous = grid.at(-1);
        const label = previous.items[0];
        const fragment = row.items[0];
        if (grid.length > 1 && row.items.length === 1 && gap > 0 && gap < headerGap * 0.85
            && /^\p{Ll}/u.test(fragment.str) && !/[.!?。！？]$/u.test(label.str) && Math.abs(fragment.x - label.x) <= 12
            && right(fragment) < body[1].x) {
            const merged = { ...label, str: `${label.str} ${fragment.str}`, bbox: unionBBoxes([label.bbox, fragment.bbox]) };
            grid[grid.length - 1] = { ...previous, items: [merged, ...previous.items.slice(1)], yBottom: row.yBottom };
            continue;
        }
        if (gap < headerGap * 0.55 || gap > headerGap * 1.6 || row.items.length !== body.length) break;
        if (!/\p{L}/u.test(row.items[0].str) || Math.abs(body[0].x - row.items[0].x) > RIGHT_EDGE_TOLERANCE) break;
        if (row.items.slice(1).some((item, index) => !(NATIVE_NUMBER.test(item.str) || MISSING_VALUE.test(item.str)) || Math.abs(right(item) - right(body[index + 1])) > RIGHT_EDGE_TOLERANCE
            || item.x - right(row.items[index]) < 7)) break;
        grid.push(row);
    }
    if (grid.length < 4) return null;
    const cells = grid.map(row => row.items.map(item => ({ text: item.str, bbox: item.bbox })));
    return { end, table: { rows: cells.map(row => row.map(cell => cell.text)), cells, headerRows: 1,
        bbox: unionBBoxes(cells.flat().map(cell => cell.bbox), viewport?.width, viewport?.height), yTop: rows[start].yTop, yBottom: grid.at(-1).yBottom } };
}

export function pageLooksBlank(profile) {
    return profile.wordCount === 0
        && profile.imageCoverage === 0
        && profile.annotationsCount === 0
        && profile.visualType === 'none';
}

export function pageLooksTableHeavy(profile) {
    return profile.tableLikelihood >= ROUTE_TABLE_LIKELIHOOD;
}
