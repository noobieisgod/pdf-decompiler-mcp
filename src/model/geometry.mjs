export const BBOX_TOLERANCE_PT = 0.5;

export function multiplyTransform(a, b) {
    return [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ];
}

function round(value) {
    return Math.round(value * 1000) / 1000;
}

export function bboxFromPoints(points) {
    if (!points?.length) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points) {
        const x = point?.[0];
        const y = point?.[1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function transformPoint(matrix, x, y) {
    return [
        matrix[0] * x + matrix[2] * y + matrix[4],
        matrix[1] * x + matrix[3] * y + matrix[5],
    ];
}

export function transformUnitRect(matrix) {
    return bboxFromPoints([
        transformPoint(matrix, 0, 0),
        transformPoint(matrix, 1, 0),
        transformPoint(matrix, 0, 1),
        transformPoint(matrix, 1, 1),
    ]);
}

export function normalizeBBox(value, pageWidth = null, pageHeight = null) {
    if (!value || typeof value !== 'object') return null;
    let { x, y, width, height } = value;
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
    if (Number.isFinite(pageWidth) && Number.isFinite(pageHeight) && pageWidth > 0 && pageHeight > 0) {
        if (x < -BBOX_TOLERANCE_PT || y < -BBOX_TOLERANCE_PT
            || x + width > pageWidth + BBOX_TOLERANCE_PT
            || y + height > pageHeight + BBOX_TOLERANCE_PT) return null;
        const right = Math.min(pageWidth, x + width);
        const bottom = Math.min(pageHeight, y + height);
        x = Math.max(0, x);
        y = Math.max(0, y);
        width = right - x;
        height = bottom - y;
    }
    if (width <= 0 || height <= 0) return null;
    return { x: round(x), y: round(y), width: round(width), height: round(height) };
}

export function unionBBoxes(values, pageWidth = null, pageHeight = null) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let count = 0;
    for (const value of values) {
        const box = normalizeBBox(value, pageWidth, pageHeight);
        if (!box) continue;
        count += 1;
        if (box.x < minX) minX = box.x;
        if (box.y < minY) minY = box.y;
        const right = box.x + box.width;
        const bottom = box.y + box.height;
        if (right > maxX) maxX = right;
        if (bottom > maxY) maxY = bottom;
    }
    if (!count) return null;
    return normalizeBBox({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, pageWidth, pageHeight);
}

export function textItemBBox(item, viewport) {
    if (!item?.transform || !viewport?.transform) return null;
    const matrix = multiplyTransform(viewport.transform, item.transform);
    const width = Math.abs(Number(item.width) || 0) * (viewport.scale || 1);
    const height = Math.abs(Number(item.height) || Math.hypot(matrix[2], matrix[3]) || 0) * (viewport.scale || 1);
    if (!width || !height) return null;
    if (item.dir === 'ttb') {
        const advance = Math.hypot(matrix[2], matrix[3]) || 1;
        const dx = -matrix[2] / advance;
        const dy = -matrix[3] / advance;
        const x = matrix[4] + dy * width / 2;
        const y = matrix[5] - dx * width / 2;
        return normalizeBBox(bboxFromPoints([
            [x, y], [x + dx * height, y + dy * height],
            [x - dy * width, y + dx * width], [x + dx * height - dy * width, y + dy * height + dx * width],
        ]), viewport.width, viewport.height);
    }
    const baselineLength = Math.hypot(matrix[0], matrix[1]) || 1;
    const ux = matrix[0] / baselineLength;
    const uy = matrix[1] / baselineLength;
    const topX = matrix[4] + (uy * height);
    const topY = matrix[5] - (ux * height);
    return normalizeBBox(bboxFromPoints([
        [topX, topY],
        [topX + ux * width, topY + uy * width],
        [matrix[4], matrix[5]],
        [matrix[4] + ux * width, matrix[5] + uy * width],
    ]), viewport.width, viewport.height);
}

export function pdfRectToBBox(rect, viewport) {
    if (!Array.isArray(rect) || rect.length < 4 || !viewport?.transform) return null;
    const [x1, y1, x2, y2] = rect.map(Number);
    if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
    return normalizeBBox(bboxFromPoints([
        transformPoint(viewport.transform, x1, y1),
        transformPoint(viewport.transform, x1, y2),
        transformPoint(viewport.transform, x2, y1),
        transformPoint(viewport.transform, x2, y2),
    ]), viewport.width, viewport.height);
}
