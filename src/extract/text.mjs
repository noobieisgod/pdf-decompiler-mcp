import { CAPTION_MAX_DIST } from '../config/constants.mjs';
import { unionBBoxes } from '../model/geometry.mjs';

export function getTextStats(items) {
    const joined = items.map(item => item.str).join(' ').trim();
    const chars = joined.length;
    const words = joined ? joined.split(/\s+/).length : 0;
    const alnum = (joined.match(/[A-Za-z0-9]/g) ?? []).length;
    const printable = (joined.match(/[ -~]/g) ?? []).length;
    return {
        text: joined,
        chars,
        words,
        printable,
        alnumRatio: printable > 0 ? alnum / printable : 0,
    };
}

function medianValue(values, fallback) {
    const clean = values.filter(v => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
    return clean.length ? clean[Math.floor(clean.length / 2)] : fallback;
}

function geometryJoinLine(lineItems) {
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

function classifyBlock(text) {
    const trimmed = text.trim();
    if (!trimmed) return { role: 'text', roleConfidence: 1 };
    const ordered = /^(\s*)(\d+)[.)]\s+\S/.exec(text);
    const unordered = /^(\s*)[-*+]\s+\S/.exec(text);
    const list = ordered || unordered;
    if (list) return {
        role: 'list',
        roleConfidence: 0.95,
        listKind: ordered ? 'ordered' : 'unordered',
        listLevel: Math.min(32, Math.floor((list[1]?.length || 0) / 2)),
        listStart: ordered ? Number(ordered[2]) : null,
        listOrdinal: ordered ? Number(ordered[2]) : null,
        listContinuation: false,
    };
    const lines = text.split('\n');
    if (lines.length > 1 && (lines.filter(line => /^ {4}|^\t/.test(line)).length >= Math.ceil(lines.length * 0.6)
        || lines.filter(line => /[{}();=]|\b(?:const|let|function|return|class|import)\b/.test(line)).length >= Math.ceil(lines.length * 0.6))) {
        return { role: 'code', roleConfidence: 0.75, codeLanguage: null };
    }
    if (trimmed.length <= 80 && /^(?:[A-Z0-9][A-Z0-9\s,:;()/-]+)$/.test(trimmed)) {
        return { role: 'heading', headingLevel: 2, roleConfidence: 0.75 };
    }
    return { role: 'text', roleConfidence: 1 };
}

function buildLineSegments(rawItems, viewport, joinLine) {
    const items = rawItems.filter(item => item.str && item.str.trim());
    if (!items.length) return { segments: [], medH: 10 };
    const sourceIndices = new Map();
    for (let i = items.length - 1; i >= 0; i -= 1) sourceIndices.set(items[i], i);

    const medH = medianValue(items.map(item => item.h || item.bbox?.height), 10);
    const baseYTol = Math.max(1.8, Math.min(medH * 0.42, 10));

    const sorted = [...items].sort((a, b) => a.yTop - b.yTop || a.x - b.x);

    const rows = [];
    let current = [];
    let anchorTop = sorted[0].yTop;
    let anchorH = sorted[0].h || sorted[0].bbox?.height || medH;
    let anchorBottom = anchorTop + anchorH;
    for (const item of sorted) {
        const itemH = item.h || item.bbox?.height || medH;
        const itemTop = item.yTop;
        const itemBottom = itemTop + itemH;
        const itemCy = (itemTop + itemBottom) / 2;
        const vOverlap = Math.min(anchorBottom, itemBottom) - Math.max(anchorTop, itemTop);
        const minH = Math.min(anchorH, itemH);
        const isSmallScript = anchorH <= medH * 1.8 && itemH < anchorH * 0.75 && item.str.trim().length <= 6
            && itemCy >= anchorTop - anchorH * 0.15 && itemCy <= anchorBottom + anchorH * 0.25;
        const overlapsExistingX = current.some(existing => {
            const exRight = existing.x + (existing.w || existing.bbox?.width || 0);
            const itRight = item.x + (item.w || item.bbox?.width || 0);
            return Math.min(exRight, itRight) - Math.max(existing.x, item.x) > 1
                && Math.abs(existing.yTop - itemTop) > Math.max(1.8, Math.min(existing.h || medH, itemH) * 0.45);
        });
        const sameLine = current.length > 0 && !overlapsExistingX && (
            (Math.abs(itemTop - anchorTop) <= Math.max(1.8, Math.min(minH * 0.48, baseYTol)) && vOverlap > 0)
            || (vOverlap >= minH * 0.65 && Math.abs(itemTop - anchorTop) <= Math.max(2.5, Math.min(minH * 0.55, 10)))
            || isSmallScript
        );
        if (current.length > 0 && !sameLine) {
            rows.push(current.sort((a, b) => a.x - b.x));
            current = [];
        }
        current.push(item);
        if (current.length === 1) {
            anchorTop = itemTop;
            anchorH = itemH;
            anchorBottom = itemBottom;
        }
    }
    if (current.length > 0) rows.push(current.sort((a, b) => a.x - b.x));

    const pageW = viewport?.width || 600;
    const rawSegments = [];
    for (const row of rows) {
        const rowH = medianValue(row.map(item => item.h || item.bbox?.height), medH);
        const segGap = Math.max(4.5, Math.min(rowH * 0.92, Math.max(16, pageW * 0.03)));
        let seg = [];
        for (const item of row) {
            const prev = seg.at(-1);
            const gap = prev ? item.x - (prev.x + (prev.w || prev.bbox?.width || 0)) : 0;
            if (prev && gap >= segGap) {
                rawSegments.push(seg);
                seg = [];
            }
            seg.push(item);
        }
        if (seg.length) rawSegments.push(seg);
    }

    const segments = [];
    for (const lineItems of rawSegments) {
        const text = joinLine(lineItems).replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const bbox = unionBBoxes(lineItems.map(item => item.bbox).filter(Boolean), viewport?.width, viewport?.height);
        const x = bbox?.x ?? Math.min(...lineItems.map(item => item.x));
        const yTop = bbox?.y ?? Math.min(...lineItems.map(item => item.yTop));
        const yBottom = bbox ? bbox.y + bbox.height : Math.max(...lineItems.map(item => item.yTop + (item.h || medH)));
        const width = bbox ? bbox.width : Math.max(0, Math.max(...lineItems.map(item => item.x + (item.w || 0))) - x);
        const height = Math.max(0.5, yBottom - yTop);
        const fontSize = medianValue(lineItems.map(item => item.h || item.bbox?.height), medH);
        const maxFontSize = Math.max(...lineItems.map(item => item.h || item.bbox?.height || 0), medH);
        const sourceIndex = Math.min(...lineItems.map(item => sourceIndices.get(item)));
        segments.push({
            text,
            bbox: bbox || { x, y: yTop, width, height },
            x,
            right: x + width,
            yTop,
            yBottom,
            width,
            height,
            fontSize,
            maxFontSize,
            spans: lineItems,
            sourceIndex,
        });
    }

    return { segments, medH };
}

function regionBounds(segments) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const segment of segments) {
        if (segment.x < minX) minX = segment.x;
        if (segment.yTop < minY) minY = segment.yTop;
        if (segment.right > maxX) maxX = segment.right;
        if (segment.yBottom > maxY) maxY = segment.yBottom;
    }
    return { x: minX, y: minY, right: maxX, bottom: maxY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

function findVerticalCutByEdges(segments) {
    const sorted = [...segments].sort((a, b) => a.x - b.x || a.right - b.right);
    let largestGap = 0;
    let cutPos = 0;
    let prevRight = null;
    for (const segment of sorted) {
        if (prevRight !== null && segment.x > prevRight) {
            const gap = segment.x - prevRight;
            if (gap > largestGap) {
                largestGap = gap;
                cutPos = (prevRight + segment.x) / 2;
            }
        }
        prevRight = prevRight === null ? segment.right : Math.max(prevRight, segment.right);
    }
    return { pos: cutPos, gap: largestGap, start: cutPos - largestGap / 2, end: cutPos + largestGap / 2 };
}

function findBestVerticalCut(segments, minVGap) {
    if (segments.length < 2) return { pos: 0, gap: 0, start: 0, end: 0 };
    const edgeCut = findVerticalCutByEdges(segments);
    if (edgeCut.gap >= minVGap) return edgeCut;

    if (segments.length >= 4) {
        const bounds = regionBounds(segments);
        const narrowThresh = bounds.width * 0.1;
        const wide = segments.filter(segment => segment.width >= narrowThresh);
        if (wide.length >= 2 && wide.length < segments.length) {
            const wideCut = findVerticalCutByEdges(wide);
            if (wideCut.gap > edgeCut.gap && wideCut.gap >= minVGap) {
                return wideCut;
            }
        }
    }
    return edgeCut;
}

function findSoftVerticalGutter(segments, minVGap, medH) {
    if (segments.length < 8) return null;
    const bounds = regionBounds(segments);
    if (bounds.width < medH * 12) return null;
    const step = Math.max(1, Math.min(medH * 0.25, 2));
    const bins = Math.ceil(bounds.width / step);
    if (bins < 10 || bins > 4000) return null;
    const counts = new Int32Array(bins);
    for (const segment of segments) {
        const i0 = Math.max(0, Math.floor((segment.x - bounds.x) / step));
        const i1 = Math.min(bins - 1, Math.floor((segment.right - bounds.x) / step));
        for (let i = i0; i <= i1; i += 1) counts[i] += 1;
    }
    const maxCross = Math.max(1, Math.floor(segments.length * 0.10));
    const minBins = Math.max(2, Math.ceil(minVGap / step));
    let bestRun = null;
    let runStart = -1;
    for (let i = 0; i <= bins; i += 1) {
        const open = i < bins && counts[i] <= maxCross;
        if (open && runStart === -1) {
            runStart = i;
        } else if (!open && runStart !== -1) {
            const runLen = i - runStart;
            const g0 = bounds.x + runStart * step;
            const g1 = bounds.x + i * step;
            if (runLen >= minBins && (g0 - bounds.x) >= bounds.width * 0.12 && (bounds.right - g1) >= bounds.width * 0.12) {
                const pos = (g0 + g1) / 2;
                const gap = g1 - g0;
                const crossing = segments.filter(segment => segment.x < g0 + 0.5 && segment.right > g1 - 0.5);
                const crossingSet = new Set(crossing);
                const left = segments.filter(segment => !crossingSet.has(segment) && segment.x + segment.width / 2 < pos);
                const right = segments.filter(segment => !crossingSet.has(segment) && segment.x + segment.width / 2 >= pos);
                if (left.length >= 4 && right.length >= 4 && crossing.length > 0 && crossing.length <= maxCross) {
                    const lb = regionBounds(left);
                    const rb = regionBounds(right);
                    const vOverlap = Math.min(lb.bottom, rb.bottom) - Math.max(lb.y, rb.y);
                    if (vOverlap >= Math.max(medH * 3, Math.min(lb.height, rb.height) * 0.35)) {
                        const score = gap / (1 + crossing.length);
                        if (!bestRun || score > bestRun.score) {
                            bestRun = { pos, gap, g0, g1, crossing, left, right, score };
                        }
                    }
                }
            }
            runStart = -1;
        }
    }
    return bestRun;
}

function findHorizontalGaps(segments) {
    const sorted = [...segments].sort((a, b) => a.yTop - b.yTop || a.yBottom - b.yBottom);
    const gaps = [];
    let prevBottom = null;
    for (const segment of sorted) {
        if (prevBottom !== null && segment.yTop > prevBottom) {
            const gap = segment.yTop - prevBottom;
            const pos = (prevBottom + segment.yTop) / 2;
            gaps.push({ pos, gap, start: prevBottom, end: segment.yTop });
        }
        prevBottom = prevBottom === null ? segment.yBottom : Math.max(prevBottom, segment.yBottom);
    }
    return gaps;
}

function findBestHorizontalCut(segments) {
    if (segments.length < 2) return { pos: 0, gap: 0, start: 0, end: 0 };
    const gaps = findHorizontalGaps(segments);
    let best = { pos: 0, gap: 0, start: 0, end: 0 };
    for (const gap of gaps) {
        if (gap.gap > best.gap) best = gap;
    }
    return best;
}

function splitVertical(segments, cutX) {
    const left = [];
    const right = [];
    for (const segment of segments) {
        const cx = segment.x + segment.width / 2;
        if (cx < cutX) left.push(segment);
        else right.push(segment);
    }
    return [left, right].filter(group => group.length > 0);
}

function splitHorizontal(segments, cutY) {
    const above = [];
    const below = [];
    for (const segment of segments) {
        const cy = segment.yTop + segment.height / 2;
        if (cy < cutY) above.push(segment);
        else below.push(segment);
    }
    return [above, below].filter(group => group.length > 0);
}

function verticalCutIsStrongColumnSplit(segments, vCut, hCut, medH) {
    const [left, right] = splitVertical(segments, vCut.pos);
    if (!left || !right) return false;
    const lb = regionBounds(left);
    const rb = regionBounds(right);
    const vOverlap = Math.min(lb.bottom, rb.bottom) - Math.max(lb.y, rb.y);
    const minColH = Math.min(lb.height, rb.height);
    if (vOverlap < Math.max(medH * 0.5, 2) && minColH > medH * 2) return false;

    if (left.length < 2 || right.length < 2) return false;
    if (!hCut || hCut.gap <= 0) return true;

    let leftAbove = null;
    let leftBelow = null;
    let rightAbove = null;
    let rightBelow = null;
    for (const segment of left) {
        const cy = segment.yTop + segment.height / 2;
        if (cy < hCut.pos) leftAbove = !leftAbove || segment.yBottom > leftAbove.yBottom ? segment : leftAbove;
        else leftBelow = !leftBelow || segment.yTop < leftBelow.yTop ? segment : leftBelow;
    }
    for (const segment of right) {
        const cy = segment.yTop + segment.height / 2;
        if (cy < hCut.pos) rightAbove = !rightAbove || segment.yBottom > rightAbove.yBottom ? segment : rightAbove;
        else rightBelow = !rightBelow || segment.yTop < rightBelow.yTop ? segment : rightBelow;
    }
    if (leftAbove && leftBelow && rightAbove && rightBelow) {
        const leftGap = leftBelow.yTop - leftAbove.yBottom;
        const rightGap = rightBelow.yTop - rightAbove.yBottom;
        const maxParaGap = Math.max(medH * 2.5, vCut.gap * 1.4);
        if (leftGap <= maxParaGap && rightGap <= maxParaGap) {
            return true;
        }
    }

    const shorterBottom = Math.min(lb.bottom, rb.bottom);
    if (shorterBottom <= hCut.start + 1) {
        const longer = lb.bottom > rb.bottom ? left : right;
        const longerBelow = longer.filter(segment => segment.yTop + segment.height / 2 >= hCut.pos);
        const longerAbove = longer.filter(segment => segment.yTop + segment.height / 2 < hCut.pos);
        if (longerAbove.length >= 2 && longerBelow.length >= 1 && hCut.gap < Math.max(36, medH * 3.5)) {
            return true;
        }
    }

    return vCut.gap >= hCut.gap;
}

function recursiveSegmentRegions(segments, medH, pageWidth, depth = 0) {
    if (segments.length <= 1 || depth > 24) {
        return segments.length ? [segments] : [];
    }

    const bounds = regionBounds(segments);
    const minVGap = Math.max(4.5, Math.min(medH * 0.80, 16));
    const minHGap = Math.max(3.5, medH * 0.55);

    const vCut = findBestVerticalCut(segments, minVGap);
    const hCut = findBestHorizontalCut(segments);

    const hasValidV = vCut.gap >= minVGap;
    const hasValidH = hCut.gap >= minHGap;

    if (hasValidV && hasValidH) {
        if (verticalCutIsStrongColumnSplit(segments, vCut, hCut, medH)) {
            const groups = splitVertical(segments, vCut.pos);
            if (groups.length > 1) {
                return groups.flatMap(group => recursiveSegmentRegions(group, medH, pageWidth, depth + 1));
            }
        }
        const groups = splitHorizontal(segments, hCut.pos);
        if (groups.length > 1) {
            return groups.flatMap(group => recursiveSegmentRegions(group, medH, pageWidth, depth + 1));
        }
    } else if (hasValidV) {
        const [left, right] = splitVertical(segments, vCut.pos);
        if (left && right) {
            const lb = regionBounds(left);
            const rb = regionBounds(right);
            const vOverlap = Math.min(lb.bottom, rb.bottom) - Math.max(lb.y, rb.y);
            if (vOverlap >= -medH * 0.25 && (left.length >= 2 || right.length >= 2 || vOverlap > 0)) {
                return [left, right].flatMap(group => recursiveSegmentRegions(group, medH, pageWidth, depth + 1));
            }
        }
    } else if (hasValidH) {
        const hGaps = findHorizontalGaps(segments).filter(gap => gap.gap >= minHGap);
        let chosenH = hCut;
        if (hGaps.length >= 2 && bounds.width >= pageWidth * 0.45) {
            // Scan top-down for the first gap isolating a top spanning band above columns,
            // and bottom-up for the last gap isolating a bottom spanning band below columns.
            let topCandidate = null;
            for (const cand of hGaps) {
                const [above, below] = splitHorizontal(segments, cand.pos);
                if (!above || !below) continue;
                const aV = above.length >= 4 ? findBestVerticalCut(above, minVGap) : { gap: 0 };
                const bV = below.length >= 4 ? findBestVerticalCut(below, minVGap) : { gap: 0 };
                if (aV.gap < minVGap && above.some(segment => segment.width >= bounds.width * 0.55) && bV.gap >= minVGap) {
                    topCandidate = { cand, spanCount: above.length };
                    break;
                }
            }
            let bottomCandidate = null;
            for (let idx = hGaps.length - 1; idx >= 0; idx -= 1) {
                const cand = hGaps[idx];
                const [above, below] = splitHorizontal(segments, cand.pos);
                if (!above || !below) continue;
                const aV = above.length >= 4 ? findBestVerticalCut(above, minVGap) : { gap: 0 };
                const bV = below.length >= 4 ? findBestVerticalCut(below, minVGap) : { gap: 0 };
                if (bV.gap < minVGap && below.some(segment => segment.width >= bounds.width * 0.55) && aV.gap >= minVGap) {
                    bottomCandidate = { cand, spanCount: below.length };
                    break;
                }
            }
            const picked = topCandidate && bottomCandidate
                ? (topCandidate.cand.gap >= bottomCandidate.cand.gap ? topCandidate : bottomCandidate)
                : (topCandidate || bottomCandidate);
            if (picked && (picked.cand.gap >= chosenH.gap * 0.35 || picked.spanCount <= 8)) {
                chosenH = picked.cand;
            }
        }
        const groups = splitHorizontal(segments, chosenH.pos);
        if (groups.length > 1) {
            const aHasV = groups[0].length >= 2 && findBestVerticalCut(groups[0], minVGap).gap >= minVGap;
            const bHasV = groups[1].length >= 2 && findBestVerticalCut(groups[1], minVGap).gap >= minVGap;
            if (aHasV || bHasV || chosenH.gap >= Math.max(medH * 1.1, 8)) {
                return groups.flatMap(group => recursiveSegmentRegions(group, medH, pageWidth, depth + 1));
            }
        }
    }

    const soft = findSoftVerticalGutter(segments, minVGap, medH);
    if (soft) {
        const crossingSorted = [...soft.crossing].sort((a, b) => (a.yTop + a.height / 2) - (b.yTop + b.height / 2) || a.x - b.x);
        const crossingSet = new Set(crossingSorted);
        const nonCrossing = segments.filter(segment => !crossingSet.has(segment));
        const output = [];
        let cursorY = -Infinity;
        for (const cross of crossingSorted) {
            const crossCy = cross.yTop + cross.height / 2;
            const band = nonCrossing.filter(segment => {
                const cy = segment.yTop + segment.height / 2;
                return cy >= cursorY && cy < crossCy;
            });
            if (band.length) {
                output.push(...recursiveSegmentRegions(band, medH, pageWidth, depth + 1));
            }
            output.push([cross]);
            cursorY = crossCy;
        }
        const tail = nonCrossing.filter(segment => segment.yTop + segment.height / 2 >= cursorY);
        if (tail.length) {
            output.push(...recursiveSegmentRegions(tail, medH, pageWidth, depth + 1));
        }
        return output;
    }

    return [segments];
}

function mergeLeafRegionIntoBlocks(regionSegments, viewport, medH, joinLine) {
    const baseYTol = Math.max(1.8, Math.min(medH * 0.45, 14));
    const sorted = [...regionSegments].sort((a, b) => {
        const dy = (a.yTop + a.height / 2) - (b.yTop + b.height / 2);
        return Math.abs(dy) > baseYTol ? dy : a.x - b.x || a.sourceIndex - b.sourceIndex;
    });

    const lines = [];
    for (const seg of sorted) {
        const prev = lines.at(-1);
        const minFont = prev ? Math.min(prev.fontSize, seg.fontSize) : 0;
        const tol = prev ? Math.max(1.8, Math.min(minFont * 0.45, baseYTol)) : 0;
        const horizontallySeparate = prev && (seg.x >= prev.right - minFont * 0.35 || prev.x >= seg.right - minFont * 0.35);
        if (prev && horizontallySeparate && Math.abs(seg.yTop - prev.anchorTop) <= tol) {
            const combinedSpans = [...prev.spans, ...seg.spans].sort((a, b) => a.x - b.x);
            const bbox = unionBBoxes([prev.bbox, seg.bbox], viewport?.width, viewport?.height);
            prev.spans = combinedSpans;
            prev.text = joinLine(combinedSpans).replace(/\s+/g, ' ').trim();
            prev.bbox = bbox;
            prev.x = bbox?.x ?? Math.min(prev.x, seg.x);
            prev.yTop = bbox?.y ?? Math.min(prev.yTop, seg.yTop);
            prev.yBottom = bbox ? bbox.y + bbox.height : Math.max(prev.yBottom, seg.yBottom);
            prev.right = prev.x + (bbox?.width ?? Math.max(prev.right - prev.x, seg.right - prev.x));
            prev.width = prev.right - prev.x;
            prev.height = prev.yBottom - prev.yTop;
            prev.fontSize = Math.max(prev.fontSize, seg.fontSize);
            prev.maxFontSize = Math.max(prev.maxFontSize, seg.maxFontSize);
            prev.sourceIndex = Math.min(prev.sourceIndex, seg.sourceIndex);
        } else {
            lines.push({ ...seg, anchorTop: seg.yTop, spans: [...seg.spans] });
        }
    }

    const blocks = [];
    let current = null;
    for (const line of lines) {
        if (!current) {
            current = {
                text: line.text,
                yTop: line.yTop,
                yBottom: line.yBottom,
                x: line.x,
                right: line.right,
                bboxes: [line.bbox],
                spans: [...line.spans],
                sourceIndex: line.sourceIndex,
                fontSize: line.maxFontSize,
                lastLineX: line.x,
                lastLineFontSize: line.fontSize,
            };
            continue;
        }
        const gap = line.yTop - current.yBottom;
        const localH = Math.min(current.lastLineFontSize, line.fontSize) || medH;
        const maxParaGap = Math.max(6, Math.min(localH * 0.95, 16));
        const xAlignTol = Math.max(16, Math.min(localH * 2.5, 36));
        const aligned = Math.abs(line.x - current.x) <= xAlignTol || Math.abs(line.x - current.lastLineX) <= xAlignTol;
        const sameScale = Math.max(current.lastLineFontSize, line.fontSize) <= Math.min(current.lastLineFontSize, line.fontSize) * 1.35;
        const startsList = /^(?:\s*)(?:(?:\d+)[.)]|\d+(?:\.\d+)+|[-*+•●])\s+\S/.test(line.text);
        const currentIsList = /^(?:\s*)(?:(?:\d+)[.)]|\d+(?:\.\d+)+|[-*+•●])\s+\S/.test(current.text);

        if (gap >= -localH * 0.35 && gap <= maxParaGap && aligned && sameScale && !startsList && !currentIsList) {
            current.text = `${current.text}\n${line.text}`;
            current.yBottom = Math.max(current.yBottom, line.yBottom);
            current.x = Math.min(current.x, line.x);
            current.right = Math.max(current.right, line.right);
            current.bboxes.push(line.bbox);
            current.spans.push(...line.spans);
            current.sourceIndex = Math.min(current.sourceIndex, line.sourceIndex);
            current.fontSize = Math.max(current.fontSize, line.maxFontSize);
            current.lastLineX = line.x;
            current.lastLineFontSize = line.fontSize;
        } else {
            blocks.push({
                ...current,
                bbox: unionBBoxes(current.bboxes, viewport?.width, viewport?.height),
                ...classifyBlock(current.text),
            });
            current = {
                text: line.text,
                yTop: line.yTop,
                yBottom: line.yBottom,
                x: line.x,
                right: line.right,
                bboxes: [line.bbox],
                spans: [...line.spans],
                sourceIndex: line.sourceIndex,
                fontSize: line.maxFontSize,
                lastLineX: line.x,
                lastLineFontSize: line.fontSize,
            };
        }
    }
    if (current) {
        blocks.push({
            ...current,
            bbox: unionBBoxes(current.bboxes, viewport?.width, viewport?.height),
            ...classifyBlock(current.text),
        });
    }
    return blocks;
}

function attachMarginNumbers(blocks, regionX, regionWidth) {
    const pageLabels = blocks.filter(block => /^\d{2,4}$/.test(block.text.trim()) && block.bbox?.x >= regionX + regionWidth * 0.72);
    const sectionLabels = blocks.filter(block => /^\d$/.test(block.text.trim()) && block.bbox?.x <= regionX + regionWidth * 0.15);
    const activePageLabels = pageLabels.length >= 3 ? pageLabels : [];
    const activeSectionLabels = sectionLabels.length >= 3 ? sectionLabels : [];
    if (!activePageLabels.length && !activeSectionLabels.length) return blocks;
    const labels = [...activePageLabels, ...activeSectionLabels];
    const result = blocks.filter(block => !labels.includes(block));
    for (const label of labels.sort((a, b) => a.bbox.y - b.bbox.y || a.sourceIndex - b.sourceIndex)) {
        let target = null;
        let distance = Infinity;
        for (const block of result) {
            if (!block.bbox) continue;
            const delta = Math.abs((block.bbox.y + block.bbox.height / 2) - (label.bbox.y + label.bbox.height / 2));
            if (delta < distance) {
                distance = delta;
                target = block;
            }
        }
        const targetIndex = target ? result.indexOf(target) : result.length - 1;
        result.splice(targetIndex + (activePageLabels.includes(label) ? 1 : 0), 0, label);
    }
    return result;
}

function verticalTextBlocks(items, viewport) {
    const spans = items.flatMap((item, sourceIndex) => item.vertical ? [{ item, sourceIndex }] : []);
    const center = ({ item }) => item.x + item.w / 2;
    spans.sort((a, b) => center(b) - center(a) || a.item.yTop - b.item.yTop || a.sourceIndex - b.sourceIndex);
    const columns = [];
    for (const span of spans) {
        const current = columns.at(-1);
        if (current && Math.abs(center(current[0]) - center(span)) <= Math.min(current[0].item.w, span.item.w) / 2) current.push(span);
        else columns.push([span]);
    }
    return columns.flatMap(column => {
        const runs = [];
        for (const span of column.sort((a, b) => a.item.yTop - b.item.yTop || a.sourceIndex - b.sourceIndex)) {
            const run = runs.at(-1);
            const previous = run?.at(-1).item;
            if (previous && span.item.yTop - previous.yTop - previous.h <= span.item.w * 1.5) run.push(span);
            else runs.push([span]);
        }
        return runs.map(run => {
            const columnItems = run.map(span => span.item);
            const bbox = unionBBoxes(columnItems.map(item => item.bbox), viewport?.width, viewport?.height);
            return {
                text: columnItems.map(item => item.str).join('').trim(),
                bbox, x: bbox.x, yTop: bbox.y, yBottom: bbox.y + bbox.height,
                spans: columnItems, sourceIndex: run[0].sourceIndex, role: 'text', roleConfidence: 1, vertical: true,
            };
        });
    }).filter(block => block.text);
}

export function buildTextBlocks(items, viewport = null, joinLine) {
    if (!items.some(item => item.vertical)) return buildHorizontalTextBlocks(items, viewport, joinLine);
    const vertical = verticalTextBlocks(items, viewport);
    if (!vertical.length) return buildHorizontalTextBlocks(items, viewport, joinLine);
    const horizontal = buildHorizontalTextBlocks(items.filter(item => !item.vertical), viewport, joinLine);
    const firstVerticalY = vertical.reduce((top, block) => Math.min(top, block.yTop), Infinity);
    const insertion = horizontal.blocks.findIndex(block => block.yBottom > firstVerticalY);
    horizontal.blocks.splice(insertion === -1 ? horizontal.blocks.length : insertion, 0, ...vertical);
    return horizontal;
}

function buildHorizontalTextBlocks(items, viewport, joinLine = geometryJoinLine) {
    if (!items.length) return { blocks: [], warnings: [] };
    const { segments, medH } = buildLineSegments(items, viewport, joinLine);
    if (!segments.length) return { blocks: [], warnings: [] };

    const width = viewport?.width || 600;
    const height = viewport?.height || 800;

    let regions;
    if (width > height * 1.25 && segments.length >= 6) {
        const split = width / 2;
        const left = segments.filter(segment => segment.x + segment.width / 2 < split);
        const right = segments.filter(segment => segment.x + segment.width / 2 >= split);
        const crosses = segments.some(segment => segment.x < split - medH && segment.right > split + medH);
        if (left.length >= 3 && right.length >= 3 && !crosses) {
            regions = [
                ...recursiveSegmentRegions(left, medH, width / 2, 0),
                ...recursiveSegmentRegions(right, medH, width / 2, 0),
            ];
        }
    }
    if (!regions) {
        const fontSizes = segments.map(segment => segment.maxFontSize).sort((a, b) => a - b);
        const medianSegFont = fontSizes[Math.floor(fontSizes.length / 2)] || medH;
        const dividers = segments
            .filter(segment => segment.text.length <= 80 && segment.width >= 80 && segment.maxFontSize >= medianSegFont * 1.5 && segment.height <= medianSegFont * 3
                && (segment.width >= width * 0.45 || !segments.some(other => other !== segment
                    && other.width >= width * 0.18 && !/^\d{1,4}$/.test(other.text.trim())
                    && Math.min(other.yBottom, segment.yBottom) > Math.max(other.yTop, segment.yTop)
                    && (other.right < segment.x - medH || other.x > segment.right + medH))))
            .sort((a, b) => a.yTop - b.yTop || a.sourceIndex - b.sourceIndex);
        if (dividers.length >= 1) {
            const dividerSet = new Set(dividers);
            regions = [];
            let startY = -Infinity;
            for (const div of dividers) {
                const band = segments.filter(segment => !dividerSet.has(segment) && segment.yTop >= startY && segment.yTop < div.yTop);
                if (band.length) regions.push(...recursiveSegmentRegions(band, medH, width, 0));
                regions.push([div]);
                startY = div.yTop;
            }
            const rem = segments.filter(segment => !dividerSet.has(segment) && segment.yTop >= startY);
            if (rem.length) regions.push(...recursiveSegmentRegions(rem, medH, width, 0));
        } else {
            regions = recursiveSegmentRegions(segments, medH, width, 0);
        }
    }

    const rawBlocks = regions.flatMap(region => mergeLeafRegionIntoBlocks(region, viewport, medH, joinLine));

    const fontSizes = rawBlocks.map(block => block.fontSize).filter(Number.isFinite).sort((a, b) => a - b);
    const medianFontSize = fontSizes.length ? fontSizes[Math.floor(fontSizes.length / 2)] : 12;
    const classifiedBlocks = rawBlocks.map(block => {
        const pageLabel = /^\d{2,4}$/.test(block.text.trim());
        const sectionDivider = block.text.trim().length <= 80 && block.bbox?.width >= 80
            && block.fontSize >= medianFontSize * 1.5 && block.bbox.height <= medianFontSize * 3;
        return {
            ...block,
            role: sectionDivider ? 'heading' : pageLabel ? 'text' : block.role,
            roleConfidence: sectionDivider ? 0.9 : pageLabel ? 0.95 : block.roleConfidence,
        };
    });

    const headingSizes = [...new Set(classifiedBlocks.filter(block => block.role === 'heading').map(block => block.fontSize))].sort((a, b) => b - a);
    const listStarts = [...new Set(classifiedBlocks.filter(block => block.role === 'list').map(block => Math.round(block.x)))].sort((a, b) => a - b);
    const semanticBlocks = classifiedBlocks.map(({ bboxes, fontSize, right, lastLineX, lastLineFontSize, ...block }) => ({
        ...block,
        ...(block.role === 'heading' ? { headingLevel: Math.min(6, headingSizes.indexOf(fontSize) + 1) } : {}),
        ...(block.role === 'list' ? { listLevel: Math.min(32, Math.max(0, listStarts.indexOf(Math.round(block.x)))), listItemId: `raw-list-item:${block.sourceIndex}` } : {}),
    }));

    let activeList = null;
    for (let index = 0; index < semanticBlocks.length; index += 1) {
        const block = semanticBlocks[index];
        if (block.role === 'list' && !block.listContinuation) {
            activeList = block;
            continue;
        }
        const gap = activeList?.bbox && block.bbox ? block.bbox.y - (activeList.bbox.y + activeList.bbox.height) : Infinity;
        if (activeList && block.role === 'text' && gap >= 0 && gap <= 28 && block.bbox.x >= activeList.bbox.x + 12) {
            semanticBlocks[index] = {
                ...block,
                role: 'list',
                roleConfidence: 0.7,
                listKind: activeList.listKind,
                listLevel: activeList.listLevel,
                listStart: activeList.listStart,
                listOrdinal: activeList.listOrdinal,
                listItemId: activeList.listItemId,
                listContinuation: true,
            };
        } else if (gap > 28 || block.role !== 'text') {
            activeList = null;
        }
    }

    return { blocks: attachMarginNumbers(semanticBlocks, 0, width), warnings: [] };
}

export function normalizeLooseText(text) {
    return text
        .replace(/\s+/g, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .trim()
        .toLowerCase();
}

export function getDominantBlockRole(textBlocks) {
    if (!textBlocks.length) {
        return 'text';
    }
    const counts = new Map();
    for (const block of textBlocks) {
        counts.set(block.role, (counts.get(block.role) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'text';
}

export function groupItemsIntoRows(items) {
    const sorted = [...items].sort((a, b) => a.yTop - b.yTop || a.x - b.x);
    const rows = [];
    for (const item of sorted) {
        const row = rows.find(existing => Math.abs(existing[0].yTop - item.yTop) <= 4);
        if (row) {
            row.push(item);
        } else {
            rows.push([item]);
        }
    }
    for (const row of rows) row.sort((a, b) => a.x - b.x);
    return rows;
}

export function findCaptionForImage(imagePos, textBlocks) {
    const imageBottom = imagePos.yTop + imagePos.h;
    let match = null;
    for (const block of textBlocks) {
        const box = block.bbox;
        const caption = block.text?.replace(/\s+/g, ' ').trim();
        if (!box || !caption) continue;
        const overlap = Math.min(box.x + box.width, imagePos.x + imagePos.w) - Math.max(box.x, imagePos.x);
        if (overlap < Math.min(box.width, imagePos.w) / 2) continue;
        const gap = Math.max(box.y - imageBottom, imagePos.yTop - box.y - box.height);
        if (gap < -2 || gap > CAPTION_MAX_DIST) continue;
        const labeled = /^(?:fig(?:ure)?\.?|chart|plate)\s+[A-Z]?\d+\b/i.test(caption);
        if (!match || (labeled && !match.labeled) || (labeled === match.labeled && gap < match.gap)) {
            match = { caption, gap, labeled };
        }
    }
    return match?.caption ?? null;
}
