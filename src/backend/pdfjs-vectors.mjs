import '../../pdfjs-polyfill.mjs';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const OPS = pdfjsLib.OPS;
const DRAW_MOVE_TO = 0;
const DRAW_LINE_TO = 1;
const DRAW_CURVE_TO = 2;
const DRAW_QUAD_TO = 3;
const DRAW_CLOSE_PATH = 4;
const MAX_PAGE_VECTORS = 4096;
const MAX_PAGE_GLYPHS = 50_000;

function multiplyCtm(m1, m2) {
    return [
        m1[0] * m2[0] + m1[2] * m2[1],
        m1[1] * m2[0] + m1[3] * m2[1],
        m1[0] * m2[2] + m1[2] * m2[3],
        m1[1] * m2[2] + m1[3] * m2[3],
        m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
        m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
    ];
}

function applyCtm(ctm, x, y) {
    return [
        ctm[0] * x + ctm[2] * y + ctm[4],
        ctm[1] * x + ctm[3] * y + ctm[5],
    ];
}

function isWhiteRgbArg(args) {
    if (!args || !args.length) return false;
    if (typeof args[0] === 'string' && args[0].startsWith('#') && args[0].length === 7) {
        const r = parseInt(args[0].slice(1, 3), 16);
        const g = parseInt(args[0].slice(3, 5), 16);
        const b = parseInt(args[0].slice(5, 7), 16);
        return r >= 252 && g >= 252 && b >= 252;
    }
    return args.length >= 3 && args[0] >= 252 && args[1] >= 252 && args[2] >= 252;
}

export function inspectPdfjsPageTextEncoding(rawItems) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
        return { nonWhitespaceChars: 0, unmappedChars: 0, unmappedRatio: 0, corrupted: false };
    }
    let compact = '';
    for (const item of rawItems) {
        if (item?.str) compact += item.str;
    }
    compact = compact.replace(/\s+/gu, '');
    const nonWhitespaceChars = compact.length;
    const unmappedChars = (compact.match(/[\u0000-\u0008\u000E-\u001F\u007F\uFFFD]/gu) || []).length;
    const unmappedRatio = nonWhitespaceChars > 0 ? unmappedChars / nonWhitespaceChars : 0;
    return {
        nonWhitespaceChars,
        unmappedChars,
        unmappedRatio,
        corrupted: nonWhitespaceChars >= 20 && unmappedRatio >= 0.25,
    };
}

function isAxisAlignedRectSubpath(points) {
    if (points.length < 4 || points.length > 5) return false;
    const pts = points.length === 5 ? points.slice(0, 4) : points;
    const xs = new Set(pts.map(p => Math.round(p[0] * 10)));
    const ys = new Set(pts.map(p => Math.round(p[1] * 10)));
    return xs.size === 2 && ys.size === 2;
}

function emitSubpath(pendingPaths, subpathPoints, closed, isFilled, isStroked) {
    if (subpathPoints.length < 2) return;
    if (isAxisAlignedRectSubpath(subpathPoints) && (closed || isFilled)) {
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const [x, y] of subpathPoints) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
        }
        pendingPaths.push({ box: [minX, minY, maxX, maxY], isRectangle: true });
        return;
    }
    for (let i = 1; i < subpathPoints.length; i += 1) {
        const [x0, y0] = subpathPoints[i - 1];
        const [x1, y1] = subpathPoints[i];
        pendingPaths.push({
            box: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
            isRectangle: false,
        });
    }
    if (closed && subpathPoints.length > 2) {
        const [x0, y0] = subpathPoints[subpathPoints.length - 1];
        const [x1, y1] = subpathPoints[0];
        if (Math.abs(x0 - x1) > 0.5 || Math.abs(y0 - y1) > 0.5) {
            pendingPaths.push({
                box: [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)],
                isRectangle: false,
            });
        }
    }
}

function decodeFlatDrawPath(pendingPaths, flat, ctm, isFilled, isStroked) {
    if (!flat || !flat.length) return;
    let idx = 0;
    let subpath = [];
    let subpathStart = null;
    let hadCurveInSubpath = false;

    const finishSubpath = closed => {
        if (subpath.length >= 2) {
            emitSubpath(pendingPaths, subpath, closed && !hadCurveInSubpath, isFilled, isStroked);
        }
        if (closed && hadCurveInSubpath && subpathStart && subpath.length >= 1) {
            const last = subpath[subpath.length - 1];
            if (Math.abs(last[0] - subpathStart[0]) > 0.5 || Math.abs(last[1] - subpathStart[1]) > 0.5) {
                pendingPaths.push({
                    box: [
                        Math.min(last[0], subpathStart[0]),
                        Math.min(last[1], subpathStart[1]),
                        Math.max(last[0], subpathStart[0]),
                        Math.max(last[1], subpathStart[1]),
                    ],
                    isRectangle: false,
                });
            }
        }
        subpath = [];
        subpathStart = null;
        hadCurveInSubpath = false;
    };

    while (idx < flat.length) {
        const op = flat[idx++];
        if (op === DRAW_MOVE_TO) {
            finishSubpath(false);
            const pt = applyCtm(ctm, flat[idx++], flat[idx++]);
            subpathStart = pt;
            subpath.push(pt);
        } else if (op === DRAW_LINE_TO) {
            const pt = applyCtm(ctm, flat[idx++], flat[idx++]);
            if (!subpathStart) subpathStart = pt;
            subpath.push(pt);
        } else if (op === DRAW_CURVE_TO) {
            const p1 = applyCtm(ctm, flat[idx++], flat[idx++]);
            const p2 = applyCtm(ctm, flat[idx++], flat[idx++]);
            const p3 = applyCtm(ctm, flat[idx++], flat[idx++]);
            if (subpath.length >= 2) {
                emitSubpath(pendingPaths, subpath, false, isFilled, isStroked);
            }
            if (subpath.length) {
                const p0 = subpath[subpath.length - 1];
                pendingPaths.push({
                    box: [Math.min(p0[0], p1[0], p2[0], p3[0]), Math.min(p0[1], p1[1], p2[1], p3[1]),
                        Math.max(p0[0], p1[0], p2[0], p3[0]), Math.max(p0[1], p1[1], p2[1], p3[1])],
                    isRectangle: false,
                });
            }
            hadCurveInSubpath = true;
            subpath = [p3];
        } else if (op === DRAW_QUAD_TO) {
            const p1 = applyCtm(ctm, flat[idx++], flat[idx++]);
            const p2 = applyCtm(ctm, flat[idx++], flat[idx++]);
            if (subpath.length >= 2) {
                emitSubpath(pendingPaths, subpath, false, isFilled, isStroked);
            }
            if (subpath.length) {
                const p0 = subpath[subpath.length - 1];
                pendingPaths.push({
                    box: [Math.min(p0[0], p1[0], p2[0]), Math.min(p0[1], p1[1], p2[1]),
                        Math.max(p0[0], p1[0], p2[0]), Math.max(p0[1], p1[1], p2[1])],
                    isRectangle: false,
                });
            }
            hadCurveInSubpath = true;
            subpath = [p2];
        } else if (op === DRAW_CLOSE_PATH) {
            finishSubpath(true);
        } else {
            break;
        }
    }
    finishSubpath(false);
}

function isMatrixLike(value) {
    return (Array.isArray(value) || ArrayBuffer.isView(value)) && value.length >= 6;
}

export async function extractPdfjsPageVectors(pdfjsPage, viewport, maxVectors = MAX_PAGE_VECTORS) {
    let opList;
    try {
        opList = await pdfjsPage.getOperatorList();
    } catch {
        return null;
    }
    const fnArray = opList?.fnArray;
    const argsArray = opList?.argsArray;
    if (!fnArray || !argsArray) return null;

    const vectors = [];
    const stack = [];
    let ctm = viewport?.transform ? [...viewport.transform] : [1, 0, 0, -1, 0, viewport?.height || 792];
    let pendingPaths = [];
    let fillIsWhite = false;
    let strokeIsWhite = false;
    let fillTransparent = false;
    let strokeTransparent = false;

    const flushPending = (isStroked, isFilled) => {
        if (!pendingPaths.length) return true;
        const effectiveStroked = isStroked && !strokeIsWhite && !strokeTransparent;
        const effectiveFilled = isFilled && !fillIsWhite && !fillTransparent;
        if (!effectiveStroked && !effectiveFilled) {
            pendingPaths = [];
            return true;
        }
        for (const p of pendingPaths) {
            const [l, t, r, b] = p.box;
            if (!Number.isFinite(l) || !Number.isFinite(t) || !Number.isFinite(r) || !Number.isFinite(b)) continue;
            if (r - l < 0.05 && b - t < 0.05) continue;
            if (vectors.length >= maxVectors) return false;
            vectors.push([l, t, r, b, effectiveStroked, p.isRectangle]);
        }
        pendingPaths = [];
        return true;
    };

    const pushState = () => stack.push({
        ctm: [...ctm],
        fillIsWhite,
        strokeIsWhite,
        fillTransparent,
        strokeTransparent,
    });
    const popState = () => {
        const prev = stack.pop();
        if (prev) {
            ctm = prev.ctm;
            fillIsWhite = prev.fillIsWhite;
            strokeIsWhite = prev.strokeIsWhite;
            fillTransparent = prev.fillTransparent;
            strokeTransparent = prev.strokeTransparent;
        }
    };

    for (let i = 0; i < fnArray.length; i += 1) {
        const fn = fnArray[i];
        const args = argsArray[i];

        if (fn === OPS.save || fn === OPS.beginGroup) {
            pushState();
        } else if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) {
            popState();
        } else if (fn === OPS.paintFormXObjectBegin) {
            pushState();
            if (Array.isArray(args) && isMatrixLike(args[0])) {
                ctm = multiplyCtm(ctm, args[0]);
            }
        } else if (fn === OPS.transform && isMatrixLike(args)) {
            ctm = multiplyCtm(ctm, args);
        } else if (fn === OPS.setFillTransparent) {
            fillTransparent = true;
        } else if (fn === OPS.setStrokeTransparent) {
            strokeTransparent = true;
        } else if (fn === OPS.setFillRGBColor) {
            fillTransparent = false;
            fillIsWhite = isWhiteRgbArg(args);
        } else if (fn === OPS.setFillGray && args) {
            fillTransparent = false;
            fillIsWhite = Number(args[0]) >= 0.98;
        } else if (fn === OPS.setFillCMYKColor && args) {
            fillTransparent = false;
            fillIsWhite = args[0] <= 0.02 && args[1] <= 0.02 && args[2] <= 0.02 && args[3] <= 0.02;
        } else if (fn === OPS.setStrokeRGBColor) {
            strokeTransparent = false;
            strokeIsWhite = isWhiteRgbArg(args);
        } else if (fn === OPS.setStrokeGray && args) {
            strokeTransparent = false;
            strokeIsWhite = Number(args[0]) >= 0.98;
        } else if (fn === OPS.setStrokeCMYKColor && args) {
            strokeTransparent = false;
            strokeIsWhite = args[0] <= 0.02 && args[1] <= 0.02 && args[2] <= 0.02 && args[3] <= 0.02;
        } else if (fn === OPS.constructPath && Array.isArray(args)) {
            const paintOp = args[0];
            const coords = args[1];
            if (typeof paintOp === 'number' && Array.isArray(coords)) {
                const isStroked = paintOp === OPS.stroke || paintOp === OPS.closeStroke || paintOp === OPS.fillStroke
                    || paintOp === OPS.eoFillStroke || paintOp === OPS.closeFillStroke || paintOp === OPS.closeEOFillStroke;
                const isFilled = paintOp === OPS.fill || paintOp === OPS.eoFill || paintOp === OPS.fillStroke
                    || paintOp === OPS.eoFillStroke || paintOp === OPS.closeFillStroke || paintOp === OPS.closeEOFillStroke;
                if (isStroked || isFilled) {
                    decodeFlatDrawPath(pendingPaths, coords[0], ctm, isFilled, isStroked);
                    if (!flushPending(isStroked, isFilled)) return null;
                } else {
                    pendingPaths = [];
                }
            }
        } else if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
            const [rx, ry, rw, rh] = args;
            const [x0, y0] = applyCtm(ctm, rx, ry);
            const [x1, y1] = applyCtm(ctm, rx + rw, ry);
            const [x2, y2] = applyCtm(ctm, rx + rw, ry + rh);
            const [x3, y3] = applyCtm(ctm, rx, ry + rh);
            pendingPaths.push({
                box: [Math.min(x0, x1, x2, x3), Math.min(y0, y1, y2, y3), Math.max(x0, x1, x2, x3), Math.max(y0, y1, y2, y3)],
                isRectangle: true,
            });
        } else if (fn === OPS.stroke || fn === OPS.closeStroke) {
            if (!flushPending(true, false)) return null;
        } else if (fn === OPS.fill || fn === OPS.eoFill) {
            if (!flushPending(false, true)) return null;
        } else if (fn === OPS.fillStroke || fn === OPS.eoFillStroke || fn === OPS.closeFillStroke || fn === OPS.closeEOFillStroke) {
            if (!flushPending(true, true)) return null;
        } else if (fn === OPS.endPath) {
            pendingPaths = [];
        }
    }
    return vectors;
}

export function rawItemsToWords(rawItems) {
    const words = [];
    let glyphs = 0;
    for (const item of rawItems || []) {
        const str = String(item.str || '');
        if (!str.trim()) continue;
        glyphs += str.length;
        if (glyphs > MAX_PAGE_GLYPHS) return null;
        const x = Number(item.x ?? item.bbox?.x ?? 0);
        const yTop = Number(item.yTop ?? item.bbox?.y ?? 0);
        const w = Math.max(0.5, Number(item.w ?? item.bbox?.width ?? 1));
        const h = Math.max(1, Number(item.h ?? item.bbox?.height ?? 10));
        const totalLen = Math.max(1, str.length);
        const baseline = yTop + h * 0.82;
        for (const match of str.matchAll(/\S+/gu)) {
            const wordText = match[0];
            const startFrac = match.index / totalLen;
            const endFrac = (match.index + wordText.length) / totalLen;
            const left = x + w * startFrac;
            const right = Math.max(left + 0.5, x + w * endFrac);
            words.push({
                text: wordText,
                baseline,
                box: [left, yTop, right, yTop + h],
            });
        }
    }
    return words;
}

export function buildPdfjsVectorHelpers(vectors, rawItems) {
    let cachedWords = null;
    const readWords = () => {
        if (cachedWords === null) cachedWords = rawItemsToWords(rawItems) || [];
        return cachedWords;
    };

    const readTableEvidence = selectBands => {
        if (!vectors || !vectors.length || vectors.length > 1024) return null;
        const tableVecs = vectors
            .filter(v => v[4] || v[5])
            .map(v => [v[0], v[1], v[2], v[3]]);
        const bands = selectBands(tableVecs);
        if (!bands.length) return null;
        return { vectors: tableVecs, bands, words: readWords() };
    };

    const withPageVectors = handler => {
        if (!vectors || !vectors.length) return null;
        return handler(vectors, readWords);
    };

    return { readTableEvidence, withPageVectors };
}
