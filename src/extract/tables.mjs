import {
    COL_X_TOLERANCE,
    ROUTE_TABLE_LIKELIHOOD,
    TABLE_MIN_COLS,
    TABLE_MIN_COV,
    TABLE_MIN_ROWS,
} from '../config/constants.mjs';
import { groupItemsIntoRows } from './text.mjs';
import { unionBBoxes } from '../model/geometry.mjs';

const NATIVE_NUMBER = /^(?:[+−-]?[(]?\p{Sc}?(?:\p{Nd}+(?:[.,]\p{Nd}+)*|[.,]\p{Nd}+)(?:[%‰]|[)])?|[—–-])$/u;
const MISSING_VALUE = /^N(?:[/.]?A|[/.]?M)\.?$/i;
const RIGHT_EDGE_TOLERANCE = 3;

function medianHeight(items) {
    const heights = items.map(item => item.h || item.bbox?.height || 0).filter(h => h > 0).sort((a, b) => a - b);
    return heights.length ? heights[Math.floor(heights.length / 2)] : 10;
}

function groupRowsScaled(items, medH) {
    const yTol = Math.max(2, Math.min(medH * 0.45, 14));
    const sorted = [...items].sort((a, b) => {
        const dy = a.yTop - b.yTop;
        return Math.abs(dy) > yTol ? dy : a.x - b.x;
    });
    const rows = [];
    for (const item of sorted) {
        const row = rows.find(existing => {
            const ref = existing[0];
            const tol = Math.max(2, Math.min(Math.min(ref.h || medH, item.h || medH) * 0.45, yTol));
            return Math.abs(ref.yTop - item.yTop) <= tol;
        });
        if (row) row.push(item);
        else rows.push([item]);
    }
    return rows;
}

function finalizeChunk(chunk) {
    const str = chunk.items.map(item => item.str).join(' ').replace(/\s+/g, ' ').trim();
    const bbox = unionBBoxes(chunk.items.map(item => item.bbox).filter(Boolean));
    return {
        str,
        x: chunk.x,
        w: Math.max(0, chunk.right - chunk.x),
        right: chunk.right,
        yTop: chunk.yTop,
        yBottom: chunk.yBottom,
        h: chunk.h,
        bbox,
        items: chunk.items,
    };
}

function buildRowChunks(row, medH) {
    const sorted = [...row].filter(item => item.str?.trim()).sort((a, b) => a.x - b.x);
    if (!sorted.length) return [];
    const chunks = [];
    let current = null;
    for (const item of sorted) {
        const itemW = item.w || item.bbox?.width || 0;
        const itemH = item.h || item.bbox?.height || medH;
        const itemRight = item.x + itemW;
        if (!current) {
            current = {
                items: [item],
                x: item.x,
                right: itemRight,
                yTop: item.yTop,
                yBottom: item.yTop + itemH,
                h: itemH,
            };
            continue;
        }
        const gap = item.x - current.right;
        const localH = Math.min(current.h, itemH);
        const maxWordGap = Math.max(4.5, Math.min(localH * 1.05, 14));
        if (gap <= maxWordGap) {
            current.items.push(item);
            current.right = Math.max(current.right, itemRight);
            current.yTop = Math.min(current.yTop, item.yTop);
            current.yBottom = Math.max(current.yBottom, item.yTop + itemH);
            current.h = Math.max(current.h, itemH);
        } else {
            chunks.push(finalizeChunk(current));
            current = {
                items: [item],
                x: item.x,
                right: itemRight,
                yTop: item.yTop,
                yBottom: item.yTop + itemH,
                h: itemH,
            };
        }
    }
    if (current) chunks.push(finalizeChunk(current));
    return chunks;
}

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

function mapChunksToAnchors(chunks, anchors, tolerance = COL_X_TOLERANCE * 8) {
    if (!anchors.length) {
        return { filledColumns: new Set(), coverage: 0, cells: [], cellItems: [], unassigned: chunks.flatMap(chunk => chunk.items) };
    }
    const cells = new Array(anchors.length).fill('');
    const filledColumns = new Set();
    const cellItems = Array.from({ length: anchors.length }, () => []);
    let unassigned;
    for (const chunk of chunks) {
        let bestIndex = -1;
        let bestDelta = Infinity;
        for (let idx = 0; idx < anchors.length; idx += 1) {
            const delta = Math.abs(chunk.x - anchors[idx]);
            if (delta < bestDelta) {
                bestDelta = delta;
                bestIndex = idx;
            }
        }
        if (bestIndex === -1 || bestDelta > tolerance) {
            (unassigned ??= []).push(...chunk.items);
            continue;
        }
        filledColumns.add(bestIndex);
        cells[bestIndex] = cells[bestIndex] ? `${cells[bestIndex]} ${chunk.str}` : chunk.str;
        cellItems[bestIndex].push(...chunk.items);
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

function isSentenceLine(text) {
    const line = text.trim();
    return /[.!?。！？]["'”’)]?$/u.test(line) && line.split(/\s+/).length >= 4;
}

function isProseLikeCell(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const words = trimmed.split(/\s+/);
    if (words.length < 4) return false;
    const lowerWords = words.filter(word => /[a-z\u00e0-\u024f]/u.test(word)).length;
    return lowerWords >= 2 && trimmed.length >= 20;
}

function looksLikeMultiColumnProse(grid, numericCellRatio) {
    if (numericCellRatio >= 0.22) return false;
    const numCols = grid[0]?.length || 0;
    if (numCols < 2) return false;

    let proseCols = 0;
    let sentenceCols = 0;
    for (let col = 0; col < numCols; col += 1) {
        const colVals = grid.map(row => (row[col] || '').trim()).filter(Boolean);
        if (colVals.length < 2) continue;
        const proseCount = colVals.filter(isProseLikeCell).length;
        const sentenceCount = colVals.filter(isSentenceLine).length;
        const avgWords = colVals.reduce((sum, value) => sum + value.split(/\s+/).length, 0) / colVals.length;
        const avgChars = colVals.reduce((sum, value) => sum + value.length, 0) / colVals.length;
        if ((proseCount / colVals.length >= 0.45 && avgWords >= 4.0) || (avgChars >= 28 && avgWords >= 4.5)) {
            proseCols += 1;
        }
        if (sentenceCount >= 2) {
            sentenceCols += 1;
        }
    }
    if (proseCols >= 2 || sentenceCols >= 2) return true;

    const populated = grid.flat().map(value => value.trim()).filter(Boolean);
    if (populated.length >= 4) {
        const totalWords = populated.reduce((sum, value) => sum + value.split(/\s+/).length, 0);
        const avgWordsAll = totalWords / populated.length;
        const longCells = populated.filter(isProseLikeCell).length / populated.length;
        if (numericCellRatio < 0.15 && avgWordsAll >= 5.5 && longCells >= 0.5) {
            return true;
        }
    }
    return false;
}

export function estimateTableLikelihood(items) {
    if (items.length < TABLE_MIN_ROWS * TABLE_MIN_COLS) {
        return 0;
    }
    const medH = medianHeight(items);
    const rows = groupItemsIntoRows(items);
    if (rows.length < TABLE_MIN_ROWS) {
        return 0;
    }
    const rowChunks = rows.map(row => buildRowChunks(row, medH)).filter(chunks => chunks.length > 0);
    if (rowChunks.length < TABLE_MIN_ROWS) {
        return 0;
    }
    const anchors = clusterAnchors(rowChunks.flatMap(chunks => chunks.map(chunk => chunk.x)));
    if (anchors.length < TABLE_MIN_COLS) {
        return 0;
    }
    const rowScores = rowChunks.map(chunks => mapChunksToAnchors(chunks, anchors).coverage);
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

    const medH = medianHeight(items);
    const anchorClusterTol = Math.max(COL_X_TOLERANCE, Math.min(medH * 0.8, 14));
    const mapTol = COL_X_TOLERANCE * 8;
    const mergeTol = COL_X_TOLERANCE * 8;

    const rowInfos = groupRowsScaled(items, medH).map(row => {
        const sorted = [...row].filter(item => item.str?.trim()).sort((a, b) => a.x - b.x);
        const chunks = buildRowChunks(sorted, medH);
        return {
            items: sorted,
            chunks,
            anchors: clusterAnchors(chunks.map(chunk => chunk.x), anchorClusterTol),
            yTop: sorted.length ? Math.min(...sorted.map(item => item.yTop)) : 0,
            yBottom: sorted.length ? Math.max(...sorted.map(item => item.yTop + (item.h || medH))) : 0,
        };
    }).filter(row => row.items.length > 0);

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
            const prevRow = tableRows.at(-1);
            if (candidate.yTop - prevRow.yBottom > Math.max(48, medH * 4.5)) {
                break;
            }
            const mapped = mapChunksToAnchors(candidate.chunks, tableAnchors, mapTol);
            const candidateHasColumns = candidate.anchors.length >= 2;
            const candidateText = candidate.items.map(item => item.str).join(' ').trim();
            const candidateLooksLikeContinuation = mapped.filledColumns.size >= 1
                && /^[a-z0-9<>=!&|()[\]{}"'.,/-]/.test(candidateText);
            const candidateLooksTableLike = (candidateHasColumns && (
                mapped.filledColumns.size >= 2
                || (tableAnchors.length >= 3 && mapped.coverage >= TABLE_MIN_COV)
            ))
                || (!candidateHasColumns && candidateLooksLikeContinuation);
            if (!candidateLooksTableLike) {
                break;
            }
            const nextAnchors = mergeAnchors(tableAnchors, candidate.anchors, mergeTol);
            if (nextAnchors.length > Math.max(12, start.anchors.length * 3 + 4)) {
                break;
            }
            tableRows.push(candidate);
            tableAnchors = nextAnchors;
            nextIndex += 1;
        }
        if (tableRows.length < TABLE_MIN_ROWS || tableAnchors.length < TABLE_MIN_COLS) {
            nonTableItems.push(...tableRows.flatMap(row => row.items));
            rowIndex = nextIndex;
            continue;
        }

        let activeAnchors = tableAnchors;
        if (tableRows.length >= 4 && activeAnchors.length >= 4) {
            const counts = new Array(activeAnchors.length).fill(0);
            for (const row of tableRows) {
                const mapped = mapChunksToAnchors(row.chunks, activeAnchors, mapTol);
                for (const col of mapped.filledColumns) counts[col] += 1;
            }
            const kept = activeAnchors.filter((_, idx) => counts[idx] >= 2);
            if (kept.length >= TABLE_MIN_COLS) {
                activeAnchors = kept;
            }
        }

        const mappedRows = tableRows.map(row => mapChunksToAnchors(row.chunks, activeAnchors, mapTol));
        const grid = mappedRows.map(row => row.cells);
        const populated = grid.flat().map(value => value.trim()).filter(Boolean);
        const totalCells = grid.length * activeAnchors.length;
        const fillDensity = totalCells > 0 ? populated.length / totalCells : 0;
        const numericRatio = populated.filter(value => /(?:^|\s)[+-]?(?:\d+[.,]?\d*|\d*\.\d+)%?(?:\s|$)/.test(value)).length / Math.max(1, populated.length);
        const strictNumericRatio = populated.filter(value => NATIVE_NUMBER.test(value) && /\p{Nd}/u.test(value)).length / Math.max(1, populated.length);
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

        const tooSparse = (activeAnchors.length >= 7 && numericRatio < 0.25 && fillDensity < 0.65)
            || (activeAnchors.length >= 6 && fillDensity < 0.45)
            || (activeAnchors.length >= 4 && fillDensity < 0.36);
        const multiColProse = looksLikeMultiColumnProse(grid, strictNumericRatio);

        if (alignedRowRatio < TABLE_MIN_COV
            || (activeAnchors.length === 2 && numericRatio < 0.2)
            || multiColProse
            || tooSparse
            || tocRowRatio >= 0.5
            || tocCellRatio >= 0.5
            || bulletRowRatio >= 0.5
            || crossesSpread) {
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
    return {
        end,
        table: {
            rows: cells.map(row => row.map(cell => cell.text)),
            cells,
            headerRows: 1,
            bbox: unionBBoxes(cells.flat().map(cell => cell.bbox), viewport?.width, viewport?.height),
            yTop: rows[start].yTop,
            yBottom: grid.at(-1).yBottom,
        },
    };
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
