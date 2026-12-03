// Generalized vector table reconstruction for native PDF pages:
// - Tier 1 (Lattice): Ruled horizontal + vertical grids and tiled cell rectangles,
//   with missing-edge span detection (rowSpan / columnSpan), bounded tall body-band
//   subdivision, exclusive O(log(R+C)) cell assignment, lazy MuPDF word splitting for
//   packed multi-column spans (verified by exact NFC character conservation), and empty
//   padding-column pruning.
// - Tier 2 (Booktabs / Horizontal-Ruled): Aligned horizontal rule stacks with caption/gap
//   splitting, bounded body X-projection whitespace gutters + segmented-rule breakpoints,
//   multi-line header collapsing (preserving spanning super-headers), and bounded
//   multi-column body-band subdivision.
//
// Defensive bounds guarantee fail-soft fallback to native text/prose without dropping
// source spans whenever dense vector graphics or oversized expanded grids exceed caps.

import { normalizeBBox, unionBBoxes } from '../model/geometry.mjs';

const LINE_MAX_THICKNESS = 3.0;
const SNAP_TOL = 2.5;
const COL_MERGE_GAP = 3.0;

export const VECTOR_TABLE_LIMITS = Object.freeze({
    maxInputVectors: 4096,
    maxRawSegments: 8192,
    maxMergedLinesPerAxis: 1024,
    maxComponents: 64,
    maxLatticeCols: 35,
    maxLatticeRows: 200,
    maxBooktabsStackRules: 250,
    maxBooktabsCols: 30,
    maxBooktabsRows: 200,
    maxTableCells: 4000,
    maxProjectionBins: 4096,
    maxTableSpan: 10_000,
    maxTablesPerPage: 32,
    maxPackedSpanExpansions: 512,
});

function medianValue(values, fallback) {
    const clean = values.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
    return clean.length ? clean[Math.floor(clean.length / 2)] : fallback;
}

function upperBoundIndex(sortedEdges, value) {
    let lo = 0;
    let hi = sortedEdges.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (sortedEdges[mid] <= value) lo = mid + 1;
        else hi = mid;
    }
    return lo - 1;
}

function geometryJoinItems(lineItems) {
    let out = '';
    let prev = null;
    for (const item of lineItems) {
        const text = item.str;
        if (!text || !text.trim()) continue;
        if (prev) {
            const prevRight = prev.x + (prev.w || prev.bbox?.width || 0);
            const gap = item.x - prevRight;
            const localH = Math.min(prev.h || 10, item.h || 10) || 10;
            const prevEndsSpace = /\s$/.test(prev.str);
            const currStartsSpace = /^\s/.test(text);
            const currStartsTightPunct = /^[,.;:!?)}\]]/.test(text.trim());
            const prevEndsTightOpen = /[({\[]$/.test(prev.str.trim());
            const needSpace = prevEndsSpace || currStartsSpace
                || (gap > Math.max(0.8, localH * (currStartsTightPunct || prevEndsTightOpen ? 0.28 : 0.12)));
            if (needSpace && !out.endsWith(' ')) out += ' ';
        }
        out += text.trim();
        prev = item;
    }
    return out.replace(/\s+/g, ' ').trim();
}

function formatCellText(items, medH) {
    const valid = items.filter(i => i.str && i.str.trim());
    if (!valid.length) return '';
    const yTol = Math.max(2, Math.min(medH * 0.45, 10));
    const sorted = [...valid].sort((a, b) => {
        const dy = a.yTop - b.yTop;
        return Math.abs(dy) > yTol ? dy : a.x - b.x;
    });
    const lines = [];
    let cur = [];
    let curY = sorted[0].yTop;
    for (const item of sorted) {
        if (cur.length && Math.abs(item.yTop - curY) > yTol) {
            lines.push(cur.sort((a, b) => a.x - b.x));
            cur = [];
        }
        cur.push(item);
        if (cur.length === 1) curY = item.yTop;
    }
    if (cur.length) lines.push(cur.sort((a, b) => a.x - b.x));
    return lines.map(geometryJoinItems).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function clusterCoords(values, tol = SNAP_TOL) {
    if (!values.length) return [];
    const sorted = [...values].sort((a, b) => a - b);
    const clusters = [[sorted[0]]];
    for (let i = 1; i < sorted.length; i += 1) {
        const last = clusters.at(-1);
        const avg = last.reduce((s, v) => s + v, 0) / last.length;
        if (sorted[i] - avg <= tol) last.push(sorted[i]);
        else clusters.push([sorted[i]]);
    }
    return clusters.map(c => c.reduce((s, v) => s + v, 0) / c.length);
}

function mergeCollinear(segments, mergeGap = COL_MERGE_GAP) {
    if (!segments.length) return [];
    const sorted = [...segments].sort((a, b) => a.coord - b.coord || a.start - b.start);
    const groups = [];
    for (const seg of sorted) {
        let group = null;
        for (let i = groups.length - 1; i >= 0; i -= 1) {
            if (Math.abs(groups[i].coord - seg.coord) <= SNAP_TOL) {
                group = groups[i];
                break;
            }
            if (seg.coord - groups[i].coord > SNAP_TOL) break;
        }
        if (group) {
            group.items.push(seg);
            group.coord = group.items.reduce((s, x) => s + x.coord, 0) / group.items.length;
        } else {
            groups.push({ coord: seg.coord, items: [seg] });
        }
    }
    const merged = [];
    for (const g of groups) {
        const byStart = g.items.sort((a, b) => a.start - b.start || a.end - b.end);
        let cur = { coord: g.coord, start: byStart[0].start, end: byStart[0].end, breaks: [] };
        for (let i = 1; i < byStart.length; i += 1) {
            const s = byStart[i];
            if (s.start <= cur.end + mergeGap) {
                if (s.start > cur.end + 0.3) cur.breaks.push((cur.end + s.start) / 2);
                cur.end = Math.max(cur.end, s.end);
            } else {
                merged.push(cur);
                cur = { coord: g.coord, start: s.start, end: s.end, breaks: [] };
            }
        }
        merged.push(cur);
    }
    return merged;
}

export function extractVectorPrimitives(vectors) {
    if (!Array.isArray(vectors) || vectors.length > VECTOR_TABLE_LIMITS.maxInputVectors) {
        return { hLines: [], vLines: [], truncated: true };
    }
    const rawH = [];
    const rawV = [];
    const cellRects = [];
    const bandRects = [];
    const exceedsRawBudget = () => (rawH.length + rawV.length) > VECTOR_TABLE_LIMITS.maxRawSegments;

    for (const [l, t, r, b, isStroked, isRectangle] of vectors) {
        if (!Number.isFinite(l) || !Number.isFinite(t) || !Number.isFinite(r) || !Number.isFinite(b)) continue;
        const w = r - l;
        const h = b - t;
        if (w < 0 || h < 0 || w > VECTOR_TABLE_LIMITS.maxTableSpan || h > VECTOR_TABLE_LIMITS.maxTableSpan) continue;
        if (h <= LINE_MAX_THICKNESS && w >= 12) {
            rawH.push({ coord: (t + b) / 2, start: l, end: r });
        } else if (w <= LINE_MAX_THICKNESS && h >= 8) {
            rawV.push({ coord: (l + r) / 2, start: t, end: b });
        } else if (isRectangle && w >= 2 && h >= 6 && h <= 40 && !isStroked) {
            bandRects.push([l, t, r, b]);
            if (w >= 14 && h >= 8) cellRects.push([l, t, r, b, false]);
        } else if (isRectangle && w >= 14 && h >= 8) {
            cellRects.push([l, t, r, b, isStroked]);
            if (isStroked) {
                rawH.push({ coord: t, start: l, end: r });
                rawH.push({ coord: b, start: l, end: r });
                rawV.push({ coord: l, start: t, end: b });
                rawV.push({ coord: r, start: t, end: b });
            }
        }
        if (exceedsRawBudget()) return { hLines: [], vLines: [], truncated: true };
    }
    if (bandRects.length >= 4) {
        bandRects.sort((a, b) => Math.abs(a[1] - b[1]) > 1.5 ? a[1] - b[1] : a[0] - b[0]);
        const mergedBands = [];
        for (const rect of bandRects) {
            const prev = mergedBands.at(-1);
            if (prev && Math.abs(prev[1] - rect[1]) <= 1.5 && Math.abs(prev[3] - rect[3]) <= 1.5 && rect[0] <= prev[2] + 2.5) {
                prev[2] = Math.max(prev[2], rect[2]);
                prev[1] = Math.min(prev[1], rect[1]);
                prev[3] = Math.max(prev[3], rect[3]);
            } else {
                mergedBands.push([...rect]);
            }
        }
        const wideBands = mergedBands.filter(([l, , r]) => (r - l) >= 120 && (r - l) <= VECTOR_TABLE_LIMITS.maxTableSpan);
        const groups = [];
        for (const band of wideBands) {
            const match = groups.find(g => Math.abs(g[0][0] - band[0]) <= 10 && Math.abs(g[0][2] - band[2]) <= 10);
            if (match) match.push(band);
            else groups.push([band]);
        }
        for (const group of groups) {
            if (group.length < 4) continue;
            for (const [l, t, r, b] of group) {
                rawH.push({ coord: t, start: l, end: r });
                rawH.push({ coord: b, start: l, end: r });
                if (exceedsRawBudget()) return { hLines: [], vLines: [], truncated: true };
            }
        }
    }
    const filledRects = cellRects.filter(r => !r[4] && (r[2] - r[0]) < 450 && (r[3] - r[1]) < 120);
    if (filledRects.length >= 6) {
        const xFreq = new Map();
        const yFreq = new Map();
        for (const r of filledRects) {
            xFreq.set(Math.round(r[0]), (xFreq.get(Math.round(r[0])) || 0) + 1);
            xFreq.set(Math.round(r[2]), (xFreq.get(Math.round(r[2])) || 0) + 1);
            yFreq.set(Math.round(r[1]), (yFreq.get(Math.round(r[1])) || 0) + 1);
            yFreq.set(Math.round(r[3]), (yFreq.get(Math.round(r[3])) || 0) + 1);
        }
        const gridFilled = filledRects.filter(r =>
            ((xFreq.get(Math.round(r[0])) || 0) >= 3 || (xFreq.get(Math.round(r[2])) || 0) >= 3)
            && ((yFreq.get(Math.round(r[1])) || 0) >= 3 || (yFreq.get(Math.round(r[3])) || 0) >= 3));
        if (gridFilled.length >= 6) {
            for (const [l, t, r, b] of gridFilled) {
                rawH.push({ coord: t, start: l, end: r });
                rawH.push({ coord: b, start: l, end: r });
                rawV.push({ coord: l, start: t, end: b });
                rawV.push({ coord: r, start: t, end: b });
                if (exceedsRawBudget()) return { hLines: [], vLines: [], truncated: true };
            }
        }
    }
    return { hLines: mergeCollinear(rawH, COL_MERGE_GAP), vLines: mergeCollinear(rawV, COL_MERGE_GAP), truncated: false };
}

function segmentsIntersect(h, v, tol = SNAP_TOL) {
    return v.coord >= h.start - tol && v.coord <= h.end + tol
        && h.coord >= v.start - tol && h.coord <= v.end + tol;
}

function hasEdgeCoverage(lines, coord, spanStart, spanEnd, tol = SNAP_TOL + 1.0) {
    const spanLen = spanEnd - spanStart;
    if (spanLen <= 0.5) return true;
    let covered = 0;
    for (const line of lines) {
        if (Math.abs(line.coord - coord) > tol) continue;
        const ov = Math.min(line.end, spanEnd) - Math.max(line.start, spanStart);
        if (ov > 0) covered += ov;
    }
    return covered >= spanLen * 0.5;
}

function groupVisualRows(items, medH) {
    const valid = items.filter(i => i.str && i.str.trim());
    if (!valid.length) return [];
    const yTol = Math.max(2, Math.min(medH * 0.45, 10));
    const sorted = [...valid].sort((a, b) => {
        const dy = a.yTop - b.yTop;
        return Math.abs(dy) > yTol ? dy : a.x - b.x;
    });
    const rows = [];
    for (const item of sorted) {
        const last = rows.at(-1);
        if (last && Math.abs(last[0].yTop - item.yTop) <= yTol) last.push(item);
        else rows.push([item]);
    }
    return rows.map(r => r.sort((a, b) => a.x - b.x));
}

function buildTextChunks(row, medH, gapFactor = 0.78) {
    const sorted = [...row].filter(i => i.str?.trim()).sort((a, b) => a.x - b.x);
    if (!sorted.length) return [];
    const chunks = [];
    let cur = null;
    for (const item of sorted) {
        const w = item.w || item.bbox?.width || 0;
        const h = item.h || item.bbox?.height || medH;
        const right = item.x + w;
        if (!cur) {
            cur = { items: [item], x: item.x, right, yTop: item.yTop, yBottom: item.yTop + h, h };
            continue;
        }
        const gap = item.x - cur.right;
        const localH = Math.min(cur.h, h);
        const maxGap = Math.max(3.0, Math.min(localH * gapFactor, 11));
        if (gap <= maxGap) {
            cur.items.push(item);
            cur.right = Math.max(cur.right, right);
            cur.yTop = Math.min(cur.yTop, item.yTop);
            cur.yBottom = Math.max(cur.yBottom, item.yTop + h);
            cur.h = Math.max(cur.h, h);
        } else {
            chunks.push(cur);
            cur = { items: [item], x: item.x, right, yTop: item.yTop, yBottom: item.yTop + h, h };
        }
    }
    if (cur) chunks.push(cur);
    return chunks;
}

function isProseLikeCell(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const cjkCount = (trimmed.match(/[\u3400-\u9fff\uf900-\ufaff]/gu) ?? []).length;
    if (cjkCount >= 18 && /[，。；：、]/u.test(trimmed)) return true;
    const words = trimmed.split(/\s+/);
    if (words.length < 5) return false;
    const lowerWords = words.filter(w => /[a-z\u00e0-\u024f]/u.test(w)).length;
    return lowerWords >= 3 && trimmed.length >= 28;
}

function isArticleLengthCell(text) {
    const trimmed = text.trim();
    if (trimmed.length < 180) return false;
    const words = trimmed.split(/\s+/);
    if (words.length < 28) return false;
    const lowerWords = words.filter(w => /[a-z\u00e0-\u024f]/u.test(w)).length;
    return lowerWords / words.length >= 0.55;
}

function columnLooksLikeWrappedProse(vals) {
    if (vals.length < 3) return false;
    let continuations = 0;
    let pairs = 0;
    for (let i = 0; i < vals.length - 1; i += 1) {
        const a = vals[i];
        const b = vals[i + 1];
        if (a.length < 10 || b.length < 10) continue;
        pairs += 1;
        if (/[a-z\u00e0-\u024f,]$/u.test(a) && /^[a-z\u00e0-\u024f]/u.test(b)) {
            continuations += 1;
        }
    }
    return pairs >= 2 && continuations >= 2 && continuations / pairs >= 0.45;
}

function isNumericCell(text) {
    const v = text.trim();
    if (!v || v.length > 32) return false;
    return /(?:^|\s)[+−-]?\(?[$€£¥]?\s*(?:\d+(?:[.,\s]\d+)*|\d*\.\d+)\)?%?(?:\s|$)/.test(v);
}

function mergeCurrencyOnlyColumns(rows, cells) {
    const nCols = rows[0]?.length || 0;
    if (nCols < 3 || rows.length < 2) return { rows, cells };
    const mergeIntoRight = new Set();
    for (let c = 0; c < nCols - 1; c += 1) {
        let symCount = 0;
        let nonEmpty = 0;
        let rightNumMatches = 0;
        for (let r = 0; r < rows.length; r += 1) {
            const val = (rows[r][c] || '').trim();
            if (!val) continue;
            nonEmpty += 1;
            if (/^[$€£¥]$/.test(val)) {
                symCount += 1;
                if (isNumericCell(rows[r][c + 1] || '')) rightNumMatches += 1;
            }
        }
        if (nonEmpty >= 1 && symCount / nonEmpty >= 0.85 && rightNumMatches >= 1) {
            const hasSpans = cells?.some(row => {
                if ((row[c]?.columnSpan ?? 1) > 1 || (row[c + 1]?.columnSpan ?? 1) > 1) return true;
                for (let prevCol = 0; prevCol < c; prevCol += 1) {
                    if ((row[prevCol]?.columnSpan ?? 1) > (c - prevCol)) return true;
                }
                return false;
            });
            if (!hasSpans) mergeIntoRight.add(c);
        }
    }
    if (!mergeIntoRight.size) return { rows, cells };
    const newRows = rows.map(row => {
        const out = [];
        for (let c = 0; c < nCols; c += 1) {
            if (mergeIntoRight.has(c)) continue;
            const prevSym = c > 0 && mergeIntoRight.has(c - 1) ? (row[c - 1] || '').trim() : '';
            const cur = (row[c] || '').trim();
            out.push(prevSym && cur ? `${prevSym} ${cur}` : (cur || prevSym));
        }
        return out;
    });
    const newCells = cells
        ? cells.map((row, r) => {
            const out = [];
            for (let c = 0; c < nCols; c += 1) {
                if (mergeIntoRight.has(c)) continue;
                const cell = row[c];
                const prevCell = c > 0 && mergeIntoRight.has(c - 1) ? row[c - 1] : null;
                if (prevCell && prevCell.text?.trim()) {
                    const mergedBox = prevCell.bbox && cell?.bbox
                        ? unionBBoxes([prevCell.bbox, cell.bbox])
                        : (cell?.bbox || prevCell.bbox || null);
                    out.push({ ...cell, text: newRows[r][out.length], bbox: mergedBox });
                } else {
                    out.push(cell);
                }
            }
            return out;
        })
        : null;
    return { rows: newRows, cells: newCells };
}

function looksLikeProseGrid(rows) {
    const numCols = rows[0]?.length || 0;
    if (numCols < 2 || rows.length < 2) return false;
    const populated = rows.flat().map(v => v.trim()).filter(Boolean);
    if (!populated.length) return true;
    const numericCount = populated.filter(isNumericCell).length;
    const numericRatio = numericCount / populated.length;
    if (numericRatio >= 0.25) return false;

    const articleCells = populated.filter(isArticleLengthCell).length;
    if (articleCells >= 2 && numericRatio < 0.2) return true;

    let proseCols = 0;
    let wrappedCols = 0;
    for (let c = 0; c < numCols; c += 1) {
        const vals = rows.map(r => (r[c] || '').trim()).filter(Boolean);
        if (vals.length < 3) continue;
        const longCount = vals.filter(isProseLikeCell).length;
        if (longCount / vals.length >= 0.55) proseCols += 1;
        if (columnLooksLikeWrappedProse(vals)) wrappedCols += 1;
    }
    if (proseCols >= 2) return true;
    if (wrappedCols >= 2 && numericRatio < 0.15) return true;
    return false;
}

function expandPackedSpans(insideItems, xs, compV, readWords, medH) {
    let wordsByY = null;
    let expansionsAttempted = 0;
    const expanded = [];
    for (const item of insideItems) {
        const itemL = item.x;
        const itemR = item.x + (item.w || item.bbox?.width || 0);
        const itemTop = item.yTop;
        const itemBot = itemTop + (item.h || item.bbox?.height || medH);
        const tokens = item.str.trim().split(/\s+/);
        const crossedRule = tokens.length >= 2
            && expansionsAttempted < VECTOR_TABLE_LIMITS.maxPackedSpanExpansions
            && xs.slice(1, -1).some(x => itemL < x - 2 && itemR > x + 2 && hasEdgeCoverage(compV, x, itemTop, itemBot, SNAP_TOL + 2));
        if (!crossedRule || !readWords) {
            expanded.push({ ...item, _sourceItem: item });
            continue;
        }
        expansionsAttempted += 1;
        if (wordsByY === null) {
            const rawWords = readWords() || [];
            wordsByY = rawWords
                .map(w => ({ w, cy: (w.box[1] + w.box[3]) / 2, cx: (w.box[0] + w.box[2]) / 2 }))
                .sort((a, b) => a.cy - b.cy);
        }
        // Binary search the Y-band [itemTop - 3, itemBot + 3] in O(log W + k)
        const minY = itemTop - 3;
        const maxY = itemBot + 3;
        let lo = 0;
        let hi = wordsByY.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (wordsByY[mid].cy < minY) lo = mid + 1;
            else hi = mid;
        }
        const matchedWords = [];
        for (let k = lo; k < wordsByY.length && wordsByY[k].cy <= maxY; k += 1) {
            const entry = wordsByY[k];
            if (entry.cx >= itemL - 2 && entry.cx <= itemR + 2) matchedWords.push(entry.w);
        }
        matchedWords.sort((a, b) => a.box[0] - b.box[0]);
        const normSpan = item.str.normalize('NFC').replace(/\s+/g, '');
        const normWords = matchedWords.map(w => w.text).join('').normalize('NFC').replace(/\s+/g, '');
        if (matchedWords.length >= 2 && normWords === normSpan) {
            for (const w of matchedWords) {
                const [wl, wt, wr, wb] = w.box;
                expanded.push({
                    str: w.text,
                    x: wl,
                    yTop: wt,
                    w: Math.max(0.5, wr - wl),
                    h: Math.max(1, wb - wt),
                    bbox: { x: wl, y: wt, width: Math.max(0.5, wr - wl), height: Math.max(1, wb - wt) },
                    _sourceItem: item,
                });
            }
        } else {
            expanded.push({ ...item, _sourceItem: item });
        }
    }
    return expanded;
}

function pruneEmptyColumns(rows, cells) {
    const nRows = rows.length;
    const nCols = rows[0]?.length || 0;
    if (nCols <= 2) return { rows, cells };
    const colHasContent = new Uint8Array(nCols);
    for (let r = 0; r < nRows; r += 1) {
        for (let c = 0; c < nCols; c += 1) {
            if (rows[r][c]) colHasContent[c] = 1;
        }
    }
    const keepCols = [];
    for (let c = 0; c < nCols; c += 1) {
        if (colHasContent[c]) keepCols.push(c);
    }
    if (keepCols.length === nCols || keepCols.length < 2) return { rows, cells };

    const newIndexOf = new Int32Array(nCols).fill(-1);
    keepCols.forEach((origC, newC) => { newIndexOf[origC] = newC; });

    const newRows = rows.map(row => keepCols.map(c => row[c]));
    const newCells = cells.map(row => keepCols.map(origC => {
        const cell = row[origC];
        if (!cell) return { text: '', bbox: null, rowSpan: 1, columnSpan: 1 };
        const span = cell.columnSpan || 1;
        if (span <= 1) return cell;
        let keptInSpan = 0;
        for (let k = origC; k < Math.min(nCols, origC + span); k += 1) {
            if (newIndexOf[k] !== -1) keptInSpan += 1;
        }
        return { ...cell, columnSpan: Math.max(1, keptInSpan) };
    }));
    return { rows: newRows, cells: newCells };
}

function extractLatticeTables(hLines, vLines, items, viewport, medH, readWords) {
    const nH = hLines.length;
    const nV = vLines.length;
    if (nH < 2 || nV < 2) return [];
    if (nH > VECTOR_TABLE_LIMITS.maxMergedLinesPerAxis || nV > VECTOR_TABLE_LIMITS.maxMergedLinesPerAxis) {
        return [];
    }

    const hVisited = new Uint8Array(nH);
    const vVisited = new Uint8Array(nV);
    const components = [];

    for (let i = 0; i < nH; i += 1) {
        if (hVisited[i]) continue;
        if (components.length >= VECTOR_TABLE_LIMITS.maxComponents) break;
        const compH = [];
        const compV = [];
        const q = [['h', i]];
        hVisited[i] = 1;
        while (q.length) {
            const [kind, idx] = q.pop();
            if (kind === 'h') {
                compH.push(hLines[idx]);
                for (let j = 0; j < nV; j += 1) {
                    if (!vVisited[j] && segmentsIntersect(hLines[idx], vLines[j])) {
                        vVisited[j] = 1;
                        q.push(['v', j]);
                    }
                }
            } else {
                compV.push(vLines[idx]);
                for (let j = 0; j < nH; j += 1) {
                    if (!hVisited[j] && segmentsIntersect(hLines[j], vLines[idx])) {
                        hVisited[j] = 1;
                        q.push(['h', j]);
                    }
                }
            }
        }
        if (compH.length >= 2 && compV.length >= 2) components.push({ h: compH, v: compV });
    }

    const tables = [];
    for (const comp of components) {
        if (tables.length >= VECTOR_TABLE_LIMITS.maxTablesPerPage) break;
        const xs = clusterCoords(comp.v.map(l => l.coord), 3.0);
        const ys = clusterCoords(comp.h.map(l => l.coord), 3.0);
        if (xs.length < 3 || ys.length < 2) continue;
        const left = xs[0];
        const right = xs.at(-1);
        const top = ys[0];
        const bottom = ys.at(-1);
        if (right - left < 50 || bottom - top < 20) continue;
        if (right - left > VECTOR_TABLE_LIMITS.maxTableSpan || bottom - top > VECTOR_TABLE_LIMITS.maxTableSpan) continue;
        if (xs.length - 1 > VECTOR_TABLE_LIMITS.maxLatticeCols || ys.length - 1 > VECTOR_TABLE_LIMITS.maxLatticeRows) continue;

        const insideItems = items.filter(item => {
            if (!item.str?.trim()) return false;
            const cx = item.x + (item.w || item.bbox?.width || 0) / 2;
            const cy = item.yTop + (item.h || item.bbox?.height || medH) / 2;
            return cx >= left - 2 && cx <= right + 2 && cy >= top - 2 && cy <= bottom + 2;
        });
        if (insideItems.length < 4) continue;

        const nCols = xs.length - 1;
        const workItems = expandPackedSpans(insideItems, xs, comp.v, readWords, medH);

        let finalYs = ys;
        if (ys.length <= 4) {
            const expandedYs = [ys[0]];
            let exceededRowCap = false;
            for (let r = 0; r < ys.length - 1; r += 1) {
                const bandTop = ys[r];
                const bandBot = ys[r + 1];
                const bandItems = workItems.filter(it => {
                    const cy = it.yTop + (it.h || medH) / 2;
                    return cy >= bandTop - 1 && cy <= bandBot + 1;
                });
                const visualRows = groupVisualRows(bandItems, medH);
                if (visualRows.length >= 3 && (bandBot - bandTop) > medH * 3.5) {
                    if (expandedYs.length + visualRows.length > VECTOR_TABLE_LIMITS.maxLatticeRows + 1) {
                        exceededRowCap = true;
                        break;
                    }
                    const multiColRows = visualRows.filter(vr => {
                        const colsHit = new Set(vr.map(it => {
                            const cx = it.x + (it.w || 0) / 2;
                            return upperBoundIndex(xs, cx);
                        }).filter(c => c >= 0 && c < nCols));
                        return colsHit.size >= 2;
                    });
                    const denseMultiCol = multiColRows.length >= 2
                        && (visualRows.length < 4 || multiColRows.length / visualRows.length >= 0.60);
                    let hasWrappedCell = false;
                    if (denseMultiCol && visualRows.length >= 4) {
                        const colLines = Array.from({ length: nCols }, () => []);
                        for (const vr of visualRows) {
                            const perCol = new Map();
                            for (const it of vr) {
                                const c = upperBoundIndex(xs, it.x + (it.w || 0) / 2);
                                if (c >= 0 && c < nCols) {
                                    if (!perCol.has(c)) perCol.set(c, []);
                                    perCol.get(c).push(it);
                                }
                            }
                            for (const [c, itemsInCol] of perCol) {
                                colLines[c].push(formatCellText(itemsInCol, medH));
                            }
                        }
                        hasWrappedCell = colLines.some(vals => columnLooksLikeWrappedProse(vals));
                    }
                    if (denseMultiCol && !hasWrappedCell) {
                        for (let k = 1; k < visualRows.length; k += 1) {
                            const prevMaxY = Math.max(...visualRows[k - 1].map(i => i.yTop + (i.h || medH)));
                            const nextMinY = Math.min(...visualRows[k].map(i => i.yTop));
                            expandedYs.push((prevMaxY + nextMinY) / 2);
                        }
                    }
                }
                expandedYs.push(bandBot);
            }
            if (exceededRowCap) continue;
            finalYs = expandedYs;
        }

        const nRows = finalYs.length - 1;
        if (nRows < 2 || nCols < 2) continue;
        if (nRows > VECTOR_TABLE_LIMITS.maxLatticeRows || nRows * nCols > VECTOR_TABLE_LIMITS.maxTableCells) {
            continue;
        }
        const syntheticYSet = new Set(finalYs.filter(y => !ys.some(orig => Math.abs(orig - y) <= 2)));

        const visited = Array.from({ length: nRows }, () => new Uint8Array(nCols));
        const cellGrid = Array.from({ length: nRows }, () => new Array(nCols).fill(null));
        const cellRectsList = [];
        for (let r = 0; r < nRows; r += 1) {
            for (let c = 0; c < nCols; c += 1) {
                if (visited[r][c]) continue;
                let cEnd = c;
                while (cEnd + 1 < nCols && !hasEdgeCoverage(comp.v, xs[cEnd + 1], finalYs[r], finalYs[r + 1])) {
                    if (visited[r][cEnd + 1]) break;
                    cEnd += 1;
                }
                let rEnd = r;
                while (rEnd + 1 < nRows
                    && !syntheticYSet.has(finalYs[rEnd + 1])
                    && !hasEdgeCoverage(comp.h, finalYs[rEnd + 1], xs[c], xs[cEnd + 1])) {
                    const leftOk = c === 0 || hasEdgeCoverage(comp.v, xs[c], finalYs[rEnd + 1], finalYs[rEnd + 2]);
                    const rightOk = cEnd === nCols - 1 || hasEdgeCoverage(comp.v, xs[cEnd + 1], finalYs[rEnd + 1], finalYs[rEnd + 2]);
                    if (!leftOk || !rightOk) break;
                    rEnd += 1;
                }
                const cellRect = { r, c, rEnd, cEnd, l: xs[c], rX: xs[cEnd + 1], t: finalYs[r], b: finalYs[rEnd + 1], items: [] };
                for (let rr = r; rr <= rEnd; rr += 1) {
                    for (let cc = c; cc <= cEnd; cc += 1) {
                        visited[rr][cc] = 1;
                        cellGrid[rr][cc] = cellRect;
                    }
                }
                cellRectsList.push(cellRect);
            }
        }

        // O(log(nRows) + log(nCols)) direct cell-grid lookup with bounded 4pt edge clamp
        const assignedSources = new Set();
        for (const item of workItems) {
            const cx = item.x + (item.w || item.bbox?.width || 0) / 2;
            const cy = item.yTop + (item.h || item.bbox?.height || medH) / 2;
            let ci = upperBoundIndex(xs, cx);
            let ri = upperBoundIndex(finalYs, cy);
            if (ci < 0 && left - cx <= 4) ci = 0;
            else if (ci >= nCols && cx - right <= 4) ci = nCols - 1;
            if (ri < 0 && top - cy <= 4) ri = 0;
            else if (ri >= nRows && cy - bottom <= 4) ri = nRows - 1;
            if (ri >= 0 && ri < nRows && ci >= 0 && ci < nCols) {
                const target = cellGrid[ri][ci];
                if (target) {
                    target.items.push(item);
                    assignedSources.add(item._sourceItem || item);
                }
            }
        }

        const gridRows = Array.from({ length: nRows }, () => new Array(nCols).fill(''));
        const gridCells = Array.from({ length: nRows }, () =>
            Array.from({ length: nCols }, () => ({ text: '', bbox: null, rowSpan: 1, columnSpan: 1 })));
        for (const cell of cellRectsList) {
            const text = formatCellText(cell.items, medH);
            const bbox = cell.items.length
                ? unionBBoxes(cell.items.map(i => i.bbox).filter(Boolean), viewport?.width, viewport?.height)
                : null;
            gridRows[cell.r][cell.c] = text;
            gridCells[cell.r][cell.c] = {
                text,
                bbox,
                rowSpan: cell.rEnd - cell.r + 1,
                columnSpan: cell.cEnd - cell.c + 1,
            };
        }

        const nonEmptyRowIdx = [];
        for (let r = 0; r < nRows; r += 1) {
            if (gridRows[r].some(Boolean)) nonEmptyRowIdx.push(r);
        }
        if (nonEmptyRowIdx.length < 2) continue;

        const populatedCells = gridRows.flat().filter(Boolean).length;
        const distinctColsWithText = new Set();
        for (let r = 0; r < nRows; r += 1) {
            for (let c = 0; c < nCols; c += 1) {
                if (gridRows[r][c]) distinctColsWithText.add(c);
            }
        }
        if (distinctColsWithText.size < 2 || populatedCells < 4) continue;

        const activeTotalCells = nonEmptyRowIdx.length * nCols;
        if (activeTotalCells >= 25 && populatedCells / activeTotalCells < 0.12) continue;

        const keptRowSet = new Set(nonEmptyRowIdx);
        let finalRows = nonEmptyRowIdx.length === nRows ? gridRows : nonEmptyRowIdx.map(r => gridRows[r]);
        let finalCells = nonEmptyRowIdx.length === nRows
            ? gridCells
            : nonEmptyRowIdx.map(r => gridCells[r].map(cell => {
                if ((cell.rowSpan || 1) <= 1) return cell;
                let surviving = 0;
                for (let rr = r; rr < r + cell.rowSpan; rr += 1) {
                    if (keptRowSet.has(rr)) surviving += 1;
                }
                return { ...cell, rowSpan: Math.max(1, surviving) };
            }));

        ({ rows: finalRows, cells: finalCells } = pruneEmptyColumns(finalRows, finalCells));
        ({ rows: finalRows, cells: finalCells } = mergeCurrencyOnlyColumns(finalRows, finalCells));
        if (looksLikeProseGrid(finalRows)) continue;

        const bbox = normalizeBBox(
            unionBBoxes(
                [...[...assignedSources].map(i => i.bbox).filter(Boolean), { x: left, y: top, width: right - left, height: bottom - top }],
                viewport?.width,
                viewport?.height,
            ),
            viewport?.width,
            viewport?.height,
        );
        if (!bbox) continue;
        tables.push({
            rows: finalRows,
            cells: finalCells,
            bbox,
            yTop: bbox.y,
            yBottom: bbox.y + bbox.height,
            consumed: assignedSources,
        });
    }
    return tables;
}

function bandLooksLikeCaptionOrProseSeparator(bandItems, medH) {
    const vRows = groupVisualRows(bandItems, medH);
    if (!vRows.length) return false;
    const text = formatCellText(bandItems, medH);
    if (/^(?:Table|Tab\.?|表)\s*\d+/i.test(text) && vRows.length <= 4) return true;
    // Long prose blocks between a table's bottom rule and a page header/footer rule
    // (single- or multi-column paragraphs with few/no numeric cells) are prose separators.
    if (vRows.length >= 6) {
        let proseChunks = 0;
        let numericChunks = 0;
        let totalChunks = 0;
        for (const vr of vRows) {
            const chunks = buildTextChunks(vr, medH, 0.72);
            for (const ch of chunks) {
                const t = formatCellText(ch.items, medH);
                if (!t) continue;
                totalChunks += 1;
                if (isProseLikeCell(t)) proseChunks += 1;
                if (isNumericCell(t)) numericChunks += 1;
            }
        }
        if (totalChunks >= 6 && numericChunks / totalChunks < 0.12 && proseChunks / totalChunks >= 0.55) {
            return true;
        }
    }
    return false;
}

function bridgeBooktabsSegmentedRules(hLines, minStandaloneWidth) {
    if (hLines.length < 2) return hLines;
    const sorted = [...hLines].sort((a, b) => a.coord - b.coord || a.start - b.start);
    const groups = [];
    for (const seg of sorted) {
        let group = null;
        for (let i = groups.length - 1; i >= 0; i -= 1) {
            if (Math.abs(groups[i].coord - seg.coord) <= SNAP_TOL) {
                group = groups[i];
                break;
            }
            if (seg.coord - groups[i].coord > SNAP_TOL) break;
        }
        if (group) {
            group.items.push(seg);
            group.coord = group.items.reduce((s, x) => s + x.coord, 0) / group.items.length;
        } else {
            groups.push({ coord: seg.coord, items: [seg] });
        }
    }
    const bridged = [];
    for (const g of groups) {
        const byStart = g.items.sort((a, b) => a.start - b.start || a.end - b.end);
        let cur = {
            coord: g.coord,
            start: byStart[0].start,
            end: byStart[0].end,
            breaks: [...(byStart[0].breaks || [])],
        };
        for (let i = 1; i < byStart.length; i += 1) {
            const s = byStart[i];
            const gap = s.start - cur.end;
            const rightW = s.end - s.start;
            // A nearby full-width rule can belong to its own table.
            const canBridge = gap <= 0 || (gap <= 15.0 && rightW < minStandaloneWidth);
            if (canBridge) {
                if (gap > 0.3) cur.breaks.push((cur.end + s.start) / 2);
                if (s.breaks?.length) cur.breaks.push(...s.breaks);
                cur.end = Math.max(cur.end, s.end);
            } else {
                bridged.push(cur);
                cur = { coord: g.coord, start: s.start, end: s.end, breaks: [...(s.breaks || [])] };
            }
        }
        bridged.push(cur);
    }
    return bridged;
}

function bandLooksLikeNumericData(bandItems, colForX, medH) {
    const vRows = groupVisualRows(bandItems, medH);
    if (!vRows.length) return false;
    const firstRow = vRows[0];
    const numCols = new Set();
    for (const ch of buildTextChunks(firstRow, medH, 0.72)) {
        const t = formatCellText(ch.items, medH);
        if (t && isNumericCell(t)) numCols.add(colForX((ch.x + ch.right) / 2));
    }
    return numCols.size >= 2;
}

function bandIsSectionSubheader(bandItems, medH) {
    const vRows = groupVisualRows(bandItems, medH);
    if (vRows.length !== 1) return false;
    const chunks = buildTextChunks(vRows[0], medH, 0.72);
    if (chunks.length !== 1) return false;
    const text = formatCellText(chunks[0].items, medH);
    return Boolean(text) && text.length <= 64 && text.endsWith(':') && !isNumericCell(text);
}

function isTrailingFootnoteRow(vr, colForX, medH) {
    const chunks = buildTextChunks(vr, medH, 0.72);
    if (!chunks.length) return false;
    const firstText = formatCellText(chunks[0].items, medH);
    if (!/^(?:Refer to|See accompanying|Note[s]?\b|\*)/i.test(firstText)) return false;
    const numCols = new Set();
    for (const ch of chunks) {
        const t = formatCellText(ch.items, medH);
        if (t && isNumericCell(t)) numCols.add(colForX((ch.x + ch.right) / 2));
    }
    return numCols.size < 2;
}

function collectDetachedHeaderRows(items, alreadyConsumed, left, right, tableTop, colStops, medH) {
    const lookback = Math.min(48, Math.max(24, medH * 5.5));
    const candidates = items.filter(it => {
        if (!it.str?.trim() || alreadyConsumed.has(it)) return false;
        const cx = it.x + (it.w || it.bbox?.width || 0) / 2;
        const cy = it.yTop + (it.h || it.bbox?.height || medH) / 2;
        return cx >= left - 4 && cx <= right + 4 && cy < tableTop - 1 && cy >= tableTop - lookback;
    });
    if (!candidates.length) return [];
    const vRows = groupVisualRows(candidates, medH);
    const maxStepGap = Math.max(16, medH * 2.2);
    const accepted = [];
    let anchorY = tableTop;
    const dataColStart = colStops.length >= 3 ? colStops[1] : left + (right - left) * 0.3;

    for (let i = vRows.length - 1; i >= 0 && accepted.length < 3; i -= 1) {
        const vr = vRows[i];
        const rowBottom = Math.max(...vr.map(it => it.yTop + (it.h || it.bbox?.height || medH)));
        const rowTop = Math.min(...vr.map(it => it.yTop));
        if (anchorY - rowBottom > maxStepGap) break;
        const rowText = formatCellText(vr, medH);
        if (!rowText || rowText.length > 80) break;
        if (/^(?:Table|Tab\.?|Figure|Fig\.?|Note|CONSOLIDATED|CONDENSED|UNAUDITED|\(in\s+(?:millions|thousands|billions))/i.test(rowText)) break;
        const chunks = buildTextChunks(vr, medH, 0.72);
        const isMultiColHeaders = chunks.length >= 2 && chunks.every(ch => formatCellText(ch.items, medH).length <= 32);
        const isSuperHeader = chunks.length === 1 && rowText.length <= 48 && chunks[0].x >= dataColStart - 16
            && !/^[A-Z0-9\s.,-]{14,}$/.test(rowText);
        if (!isMultiColHeaders && !isSuperHeader) break;
        accepted.unshift({ isHeader: true, items: vr, detectColSpan: isSuperHeader || chunks.length < colStops.length - 1, rowTop });
        anchorY = rowTop;
    }
    return accepted;
}

function extractBooktabsTables(hLines, items, viewport, medH, alreadyConsumed, remainingTableBudget) {
    if (remainingTableBudget <= 0 || hLines.length > VECTOR_TABLE_LIMITS.maxMergedLinesPerAxis) return [];
    const pageW = viewport?.width || 600;
    const pageH = viewport?.height || 800;
    const minStandaloneWidth = Math.max(80, pageW * 0.22);
    const bridgedH = bridgeBooktabsSegmentedRules(hLines, minStandaloneWidth);
    const wideRules = bridgedH
        .filter(h => (h.end - h.start) >= minStandaloneWidth && (h.end - h.start) <= VECTOR_TABLE_LIMITS.maxTableSpan)
        .sort((a, b) => a.coord - b.coord);
    if (wideRules.length < 2) return [];

    const rawStacks = [];
    for (const rule of wideRules) {
        let matched = null;
        for (const stack of rawStacks) {
            const ref = stack.at(-1);
            const sameX = Math.abs(rule.start - stack[0].start) <= 18 && Math.abs(rule.end - stack[0].end) <= 18;
            const notTooFar = (rule.coord - ref.coord) <= Math.max(pageH * 0.65, 420);
            if (sameX && notTooFar) {
                matched = stack;
                break;
            }
        }
        if (matched) matched.push(rule);
        else rawStacks.push([rule]);
    }

    const stacks = [];
    for (const raw of rawStacks) {
        if (raw.length < 2 || raw.length > VECTOR_TABLE_LIMITS.maxBooktabsStackRules) continue;
        const left = Math.min(...raw.map(r => r.start));
        const right = Math.max(...raw.map(r => r.end));
        if (right - left > VECTOR_TABLE_LIMITS.maxTableSpan) continue;
        // Pre-filter items in this stack's X/Y envelope once instead of scanning all page items per rule pair
        const rawTop = raw[0].coord;
        const rawBot = raw.at(-1).coord;
        const stackItems = items.filter(it => {
            if (!it.str?.trim() || alreadyConsumed.has(it)) return false;
            const cx = it.x + (it.w || it.bbox?.width || 0) / 2;
            const cy = it.yTop + (it.h || it.bbox?.height || medH) / 2;
            return cx >= left - 4 && cx <= right + 4 && cy >= rawTop - 2 && cy <= rawBot + 2;
        });
        let cur = [raw[0]];
        for (let i = 1; i < raw.length; i += 1) {
            const bTop = raw[i - 1].coord;
            const bBot = raw[i].coord;
            const bItems = stackItems.filter(it => {
                const cy = it.yTop + (it.h || it.bbox?.height || medH) / 2;
                return cy > bTop + 1 && cy < bBot - 1;
            });
            const isCaptionSep = bItems.length > 0 && bandLooksLikeCaptionOrProseSeparator(bItems, medH);
            const isEmptyWideGap = bItems.length === 0 && (bBot - bTop) >= Math.max(18, medH * 2.0);
            if (isCaptionSep || isEmptyWideGap) {
                if (cur.length >= 2) stacks.push(cur);
                cur = [raw[i]];
            } else {
                cur.push(raw[i]);
            }
        }
        if (cur.length >= 2) stacks.push(cur);
    }

    const tables = [];
    for (const stack of stacks) {
        if (tables.length >= remainingTableBudget) break;
        if (stack.length < 2 || stack.length > VECTOR_TABLE_LIMITS.maxBooktabsStackRules) continue;
        const left = Math.min(...stack.map(r => r.start));
        const right = Math.max(...stack.map(r => r.end));
        const top = stack[0].coord;
        const bottom = stack.at(-1).coord;
        if (bottom - top < 20 || bottom - top > VECTOR_TABLE_LIMITS.maxTableSpan) continue;
        if (right - left > VECTOR_TABLE_LIMITS.maxTableSpan) continue;
        if (stack.length === 2 && (bottom - top) > pageH * 0.72) continue;

        const regionItems = items.filter(item => {
            if (!item.str?.trim() || alreadyConsumed.has(item)) return false;
            const cx = item.x + (item.w || item.bbox?.width || 0) / 2;
            const cy = item.yTop + (item.h || item.bbox?.height || medH) / 2;
            return cx >= left - 4 && cx <= right + 4 && cy >= top - 2 && cy <= bottom + 2;
        });
        if (regionItems.length < 4) continue;

        const bands = [];
        for (let i = 0; i < stack.length - 1; i += 1) {
            const bTop = stack[i].coord;
            const bBot = stack[i + 1].coord;
            if (bBot - bTop < 4) continue;
            const bItems = regionItems.filter(it => {
                const cy = it.yTop + (it.h || medH) / 2;
                return cy >= bTop - 1 && cy <= bBot + 1;
            });
            if (bItems.length) bands.push({ top: bTop, bottom: bBot, items: bItems, rule: stack[i] });
        }
        if (!bands.length) continue;

        while (bands.length >= 2 && bandLooksLikeCaptionOrProseSeparator(bands[0].items, medH)) {
            bands.shift();
        }
        if (!bands.length) continue;

        let tableTop = bands[0].top;
        const tableBottom = bands.at(-1).bottom;

        const bodyBands = bands.length >= 2 ? bands.slice(1) : bands;
        const allChunks = [];
        let totalBodyVisualRows = 0;
        for (const band of bodyBands) {
            const vRows = groupVisualRows(band.items, medH);
            totalBodyVisualRows += vRows.length;
            for (const vr of vRows) {
                const chunks = buildTextChunks(vr, medH, 0.72);
                if (chunks.length === 1 && (chunks[0].right - chunks[0].x) > (right - left) * 0.55) continue;
                allChunks.push(...chunks);
            }
        }
        if (allChunks.length < 4) continue;

        const spanW = right - left;
        const step = Math.max(1.0, spanW / VECTOR_TABLE_LIMITS.maxProjectionBins);
        const nBins = Math.min(VECTOR_TABLE_LIMITS.maxProjectionBins, Math.max(10, Math.ceil(spanW / step)));
        const counts = new Int32Array(nBins);
        for (const ch of allChunks) {
            const i0 = Math.max(0, Math.min(nBins - 1, Math.floor((ch.x - left) / step)));
            const i1 = Math.max(0, Math.min(nBins - 1, Math.floor((ch.right - left) / step)));
            for (let i = i0; i <= i1; i += 1) counts[i] += 1;
        }

        const allowCross = totalBodyVisualRows >= 8 ? 1 : 0;
        const minGutterW = Math.max(3.0, Math.min(medH * 0.42, 7));
        const gutters = [];
        let runStart = -1;
        for (let i = 0; i <= nBins; i += 1) {
            const open = i < nBins && counts[i] <= allowCross;
            if (open && runStart === -1) runStart = i;
            else if (!open && runStart !== -1) {
                const g0 = left + runStart * step;
                const g1 = left + i * step;
                if ((g1 - g0) >= minGutterW && runStart > 2 && i < nBins - 2) {
                    gutters.push((g0 + g1) / 2);
                }
                runStart = -1;
            }
        }

        const allBreaks = stack.flatMap(r => r.breaks || []);
        if (allBreaks.length >= 2) {
            const clusteredBreaks = clusterCoords(allBreaks, 3.0).filter(bx => {
                const nearCount = allBreaks.filter(b => Math.abs(b - bx) <= 3.0).length;
                return nearCount >= 2 && bx > left + 10 && bx < right - 10;
            });
            for (const bx of clusteredBreaks) {
                if (!gutters.some(g => Math.abs(g - bx) <= 8)) {
                    const bin = Math.min(nBins - 1, Math.max(0, Math.floor((bx - left) / step)));
                    if (counts[bin] <= Math.max(1, Math.floor(totalBodyVisualRows * 0.15))) {
                        gutters.push(bx);
                    }
                }
            }
        }

        gutters.sort((a, b) => a - b);
        const colStops = [left - 4, ...gutters, right + 4];
        const nCols = colStops.length - 1;
        if (nCols < 2 || nCols > VECTOR_TABLE_LIMITS.maxBooktabsCols) continue;

        const colForX = cx => Math.max(0, Math.min(nCols - 1, upperBoundIndex(colStops, cx)));

        const logicalRows = [];
        let headerRowCount = 0;
        let exceededRows = false;
        const startsWithData = bandLooksLikeNumericData(bands[0].items, colForX, medH)
            || (bandIsSectionSubheader(bands[0].items, medH) && bands.length >= 2 && bandLooksLikeNumericData(bands[1].items, colForX, medH));
        const detachedHeaders = startsWithData
            ? collectDetachedHeaderRows(items, alreadyConsumed, left, right, tableTop, colStops, medH)
            : [];
        if (detachedHeaders.length) {
            for (const dh of detachedHeaders) {
                logicalRows.push({ isHeader: true, items: dh.items, detectColSpan: dh.detectColSpan });
            }
            headerRowCount = detachedHeaders.length;
            tableTop = Math.min(tableTop, detachedHeaders[0].rowTop);
        }
        for (let bi = 0; bi < bands.length; bi += 1) {
            const band = bands[bi];
            const isHeader = detachedHeaders.length === 0 && bands.length >= 2 && bi === 0;
            const rawVRows = groupVisualRows(band.items, medH);
            const vRows = bi === bands.length - 1 && !isHeader
                ? rawVRows.filter((vr, idx) => idx < rawVRows.length - 1 || !isTrailingFootnoteRow(vr, colForX, medH))
                : rawVRows;
            if (!vRows.length) continue;

            if (isHeader) {
                const row0Chunks = vRows.length >= 2 ? buildTextChunks(vRows[0], medH, 0.72) : [];
                const hasSuperHeader = row0Chunks.some(ch => {
                    let hitCols = 0;
                    for (let c = 0; c < nCols; c += 1) {
                        const ov = Math.min(ch.right, colStops[c + 1]) - Math.max(ch.x, colStops[c]);
                        if (ov > Math.min(ch.right - ch.x, colStops[c + 1] - colStops[c]) * 0.25 && ov > 2) hitCols += 1;
                    }
                    return hitCols >= 2;
                });
                if (hasSuperHeader) {
                    logicalRows.push({ isHeader: true, items: vRows[0], detectColSpan: true });
                    logicalRows.push({ isHeader: true, items: vRows.slice(1).flat(), detectColSpan: false });
                    headerRowCount = 2;
                } else {
                    logicalRows.push({ isHeader: true, items: band.items, detectColSpan: vRows.length === 1 });
                    headerRowCount = 1;
                }
                continue;
            }

            const multiColVRows = vRows.filter(vr => {
                const colsHit = new Set(vr.map(it => colForX(it.x + (it.w || it.bbox?.width || 0) / 2)));
                return colsHit.size >= 2;
            }).length;

            const shouldSubdivide = vRows.length >= 2 && (
                bands.length <= 3
                || (multiColVRows >= 2 && multiColVRows >= vRows.length * 0.5)
            );

            if (shouldSubdivide) {
                if (logicalRows.length + vRows.length > VECTOR_TABLE_LIMITS.maxBooktabsRows) {
                    exceededRows = true;
                    break;
                }
                for (const vr of vRows) {
                    logicalRows.push({ isHeader: false, items: vr, detectColSpan: false });
                }
            } else {
                logicalRows.push({ isHeader: false, items: band.items, detectColSpan: false });
            }
            if (logicalRows.length > VECTOR_TABLE_LIMITS.maxBooktabsRows) {
                exceededRows = true;
                break;
            }
        }

        if (exceededRows || logicalRows.length < 2) continue;
        if (logicalRows.length * nCols > VECTOR_TABLE_LIMITS.maxTableCells) continue;

        const gridRows = [];
        const gridCells = [];
        const assignedItems = new Set();
        for (const lr of logicalRows) {
            const rowVals = new Array(nCols).fill('');
            const rowCellItems = Array.from({ length: nCols }, () => []);
            const rowCellMeta = Array.from({ length: nCols }, () => ({ columnSpan: 1 }));

            if (lr.detectColSpan) {
                const chunks = buildTextChunks(lr.items, medH, 0.72);
                for (const ch of chunks) {
                    const spanned = [];
                    for (let c = 0; c < nCols; c += 1) {
                        const ov = Math.min(ch.right, colStops[c + 1]) - Math.max(ch.x, colStops[c]);
                        const colW = colStops[c + 1] - colStops[c];
                        if (ov > Math.min(ch.right - ch.x, colW) * 0.25 && ov > 2) spanned.push(c);
                    }
                    if (spanned.length >= 2) {
                        const c0 = spanned[0];
                        const c1 = spanned.at(-1);
                        rowCellItems[c0].push(...ch.items);
                        rowCellMeta[c0].columnSpan = Math.max(rowCellMeta[c0].columnSpan, c1 - c0 + 1);
                    } else {
                        const c = colForX((ch.x + ch.right) / 2);
                        rowCellItems[c].push(...ch.items);
                    }
                }
            } else {
                for (const item of lr.items) {
                    const c = colForX(item.x + (item.w || item.bbox?.width || 0) / 2);
                    rowCellItems[c].push(item);
                }
            }

            const cells = rowCellItems.map((cItems, c) => {
                const text = formatCellText(cItems, medH);
                rowVals[c] = text;
                const bbox = cItems.length
                    ? unionBBoxes(cItems.map(i => i.bbox).filter(Boolean), viewport?.width, viewport?.height)
                    : null;
                return { text, bbox, rowSpan: 1, columnSpan: rowCellMeta[c].columnSpan };
            });
            if (rowVals.some(Boolean)) {
                gridRows.push(rowVals);
                gridCells.push(cells);
                for (const cItems of rowCellItems) {
                    for (const it of cItems) assignedItems.add(it);
                }
            }
        }

        if (gridRows.length < 2) continue;
        const multiColRowRatio = gridRows.filter(r => r.filter(Boolean).length >= 2).length / gridRows.length;
        if (multiColRowRatio < 0.45) continue;
        if (looksLikeProseGrid(gridRows)) continue;

        const populated = gridRows.flat().filter(Boolean).length;
        const fillDensity = populated / (gridRows.length * nCols);
        if (nCols >= 6 && fillDensity < 0.25) continue;

        const prunedBase = pruneEmptyColumns(gridRows, gridCells);
        const pruned = mergeCurrencyOnlyColumns(prunedBase.rows, prunedBase.cells);
        const bbox = normalizeBBox(
            unionBBoxes(
                [...[...assignedItems].map(i => i.bbox).filter(Boolean), { x: left, y: tableTop, width: right - left, height: tableBottom - tableTop }],
                viewport?.width,
                viewport?.height,
            ),
            viewport?.width,
            viewport?.height,
        );
        if (!bbox) continue;
        tables.push({
            rows: pruned.rows,
            cells: pruned.cells,
            headerRows: headerRowCount || 1,
            bbox,
            yTop: bbox.y,
            yBottom: bbox.y + bbox.height,
            consumed: assignedItems,
        });
    }
    return tables;
}

function hasUnconsumedAdjacentNumericColumns(table, allItems, consumed, medH) {
    if (!table?.bbox || !table.rows?.length || table.rows.length < 4) return false;
    const tLeft = table.bbox.x;
    const tRight = table.bbox.x + table.bbox.width;
    const tTop = table.bbox.y;
    const tBottom = table.bbox.y + table.bbox.height;
    const adjacent = allItems.filter(it => {
        if (!it.str?.trim() || consumed.has(it) || table.consumed?.has(it)) return false;
        const cy = it.yTop + (it.h || it.bbox?.height || medH) / 2;
        if (cy < tTop - 2 || cy > tBottom + 2) return false;
        const rightGap = it.x - tRight;
        const leftGap = tLeft - (it.x + (it.w || it.bbox?.width || 0));
        return (rightGap >= -2 && rightGap <= 60) || (leftGap >= -2 && leftGap <= 60);
    });
    if (adjacent.length < 4) return false;
    const adjRows = groupVisualRows(adjacent, medH);
    if (adjRows.length < Math.max(4, Math.floor(table.rows.length * 0.4))) return false;
    let numericOnlyRows = 0;
    for (const vr of adjRows) {
        const chunks = buildTextChunks(vr, medH, 0.72);
        const texts = chunks.map(ch => formatCellText(ch.items, medH)).filter(Boolean);
        if (!texts.length) continue;
        const hasProseLabel = texts.some(t => !isNumericCell(t) && t !== '$' && t !== '—' && t !== '-' && /[A-Za-z]{4,}/.test(t) && t.split(/\s+/).length >= 2);
        const hasNumber = texts.some(t => isNumericCell(t));
        if (hasNumber && !hasProseLabel) numericOnlyRows += 1;
    }
    return numericOnlyRows >= Math.max(4, Math.floor(adjRows.length * 0.6));
}

function isSplitNumericLatticeShard(candidate, allLattice, allItems, medH) {
    if (!candidate?.bbox || !candidate.rows?.length || candidate.rows.length < 4) return false;
    // Check if another lattice table sits immediately adjacent (<= 15pt gap) with overlapping Y
    // and at least one of them is a numeric-only shard without a multi-word text label column.
    const isNumericOnlyTable = tbl => {
        let numRows = 0;
        let labelRows = 0;
        for (const r of tbl.rows) {
            const nonEmpty = r.filter(Boolean);
            if (!nonEmpty.length) continue;
            if (nonEmpty.some(c => isNumericCell(c))) numRows += 1;
            if (nonEmpty.some(c => !isNumericCell(c) && c !== '$' && c !== '—' && c !== '-' && /[A-Za-z]{4,}/.test(c) && c.split(/\s+/).length >= 2)) labelRows += 1;
        }
        return numRows >= 4 && labelRows <= Math.max(1, Math.floor(tbl.rows.length * 0.15));
    };
    const cLeft = candidate.bbox.x;
    const cRight = candidate.bbox.x + candidate.bbox.width;
    const cTop = candidate.bbox.y;
    const cBot = candidate.bbox.y + candidate.bbox.height;
    for (const other of allLattice) {
        if (other === candidate || !other?.bbox) continue;
        const oLeft = other.bbox.x;
        const oRight = other.bbox.x + other.bbox.width;
        const oTop = other.bbox.y;
        const oBot = other.bbox.y + other.bbox.height;
        const yOv = Math.min(cBot, oBot) - Math.max(cTop, oTop);
        const minH = Math.min(cBot - cTop, oBot - oTop);
        if (minH <= 0 || yOv / minH < 0.5) continue;
        const xGap = Math.max(oLeft - cRight, cLeft - oRight);
        if (xGap >= -2 && xGap <= 15 && (isNumericOnlyTable(candidate) || isNumericOnlyTable(other))) {
            return true;
        }
    }
    return hasUnconsumedAdjacentNumericColumns(candidate, allItems, new Set(), medH);
}

export function extractVectorTables(vectors, items, viewport, readWords = null) {
    if (!vectors?.length || !items?.length) return { tables: [], nonTableItems: items || [] };
    if (vectors.length > VECTOR_TABLE_LIMITS.maxInputVectors) {
        return { tables: [], nonTableItems: items };
    }
    const horizontalItems = items.filter(item => !item.vertical);
    if (horizontalItems.length < 4) return { tables: [], nonTableItems: items };

    const medH = medianValue(horizontalItems.map(i => i.h || i.bbox?.height), 10);
    const { hLines, vLines, truncated } = extractVectorPrimitives(vectors);
    if (truncated) return { tables: [], nonTableItems: items };

    const rawLattice = extractLatticeTables(hLines, vLines, horizontalItems, viewport, medH, readWords);
    const lattice = rawLattice.filter(t => !isSplitNumericLatticeShard(t, rawLattice, horizontalItems, medH));
    const consumed = new Set();
    for (const t of lattice) {
        for (const it of t.consumed) consumed.add(it);
    }

    const remainingH = hLines.filter(h => !lattice.some(t =>
        h.coord >= t.yTop - 3 && h.coord <= t.yBottom + 3
        && h.start >= t.bbox.x - 5 && h.end <= t.bbox.x + t.bbox.width + 5));

    const rawBooktabs = extractBooktabsTables(
        remainingH,
        horizontalItems,
        viewport,
        medH,
        consumed,
        VECTOR_TABLE_LIMITS.maxTablesPerPage - lattice.length,
    );
    const booktabs = rawBooktabs.filter(t => !hasUnconsumedAdjacentNumericColumns(t, horizontalItems, consumed, medH));
    for (const t of booktabs) {
        for (const it of t.consumed) consumed.add(it);
    }

    const tables = [...lattice, ...booktabs]
        .sort((a, b) => a.yTop - b.yTop || (a.bbox?.x ?? 0) - (b.bbox?.x ?? 0))
        .map(({ consumed: _consumed, ...rest }) => rest);
    const nonTableItems = items.filter(it => !consumed.has(it));
    return { tables, nonTableItems };
}
