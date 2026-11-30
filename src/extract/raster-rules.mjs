// Bounded raster rule extraction for scanned/image-only PDF pages.
// Detects thin horizontal and vertical table rules (dark, gray, or colored)
// while rejecting text strokes, solid dark banners, and photographic regions,
// returning PDF-coordinate vector tuples consumable by extractVectorTables.

export const RASTER_RULE_LIMITS = Object.freeze({
    maxPixels: 12_000_000,
    maxVectors: 2048,
    maxRawRunsPerAxis: 4096,
});

function buildRuleMask(pixels, width, height) {
    const total = width * height;
    const mask = new Uint8Array(total);
    for (let i = 0; i < total; i += 1) {
        const off = i << 2;
        const r = pixels[off];
        const g = pixels[off + 1];
        const b = pixels[off + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        // Dark/medium-gray rules OR colored rules (e.g. blue/teal financial/textbook rules)
        if (lum < 215 || (maxC - minC > 40 && lum < 238)) {
            mask[i] = 1;
        }
    }
    return mask;
}

function scanAxisRules({ along, across, getMask, minLength, maxThickness, maxGap = 2 }) {
    const bands = [];
    let previous = [];

    for (let axis = 0; axis < along; axis += 1) {
        const current = [];
        let runStart = -1;
        let lastInk = -1;
        let gap = 0;
        let inkCount = 0;

        const flushRun = () => {
            if (runStart < 0) return;
            const runEnd = lastInk + 1;
            const runLen = runEnd - runStart;
            if (runLen >= minLength && inkCount / runLen >= 0.90) {
                let matched = null;
                for (let i = 0; i < previous.length; i += 1) {
                    const prev = previous[i];
                    const ovStart = Math.max(prev.start, runStart);
                    const ovEnd = Math.min(prev.end, runEnd);
                    const ov = ovEnd - ovStart;
                    if (ov > 0 && (
                        (Math.abs(prev.start - runStart) <= 4 && Math.abs(prev.end - runEnd) <= 4)
                        || ov >= Math.min(prev.end - prev.start, runLen) * 0.85
                    )) {
                        matched = prev;
                        break;
                    }
                }
                if (matched) {
                    matched.last = axis;
                    matched.start = Math.min(matched.start, runStart);
                    matched.end = Math.max(matched.end, runEnd);
                    current.push(matched);
                } else {
                    const band = { first: axis, last: axis, start: runStart, end: runEnd };
                    bands.push(band);
                    current.push(band);
                }
            }
            runStart = -1;
            lastInk = -1;
            gap = 0;
            inkCount = 0;
        };

        for (let pos = 0; pos < across; pos += 1) {
            if (getMask(axis, pos)) {
                if (runStart < 0) runStart = pos;
                lastInk = pos;
                inkCount += 1;
                gap = 0;
            } else if (runStart >= 0) {
                gap += 1;
                if (gap > maxGap) flushRun();
            }
        }
        flushRun();
        previous = current;
        if (bands.length > RASTER_RULE_LIMITS.maxRawRunsPerAxis) return [];
    }

    const accepted = [];
    const margin = 3;
    for (const band of bands) {
        const thickness = band.last - band.first + 1;
        if (thickness > maxThickness) continue;
        const len = band.end - band.start;
        const samples = Math.min(32, Math.max(8, Math.floor(len / 8)));
        const beforeAxis = band.first - margin;
        const afterAxis = band.last + margin;
        let lightBefore = 0;
        let lightAfter = 0;
        for (let s = 0; s < samples; s += 1) {
            const pos = band.start + Math.floor(((s + 0.5) * len) / samples);
            if (beforeAxis < 0 || !getMask(beforeAxis, pos)) lightBefore += 1;
            if (afterAxis >= along || !getMask(afterAxis, pos)) lightAfter += 1;
        }
        const beforeRatio = lightBefore / samples;
        const afterRatio = lightAfter / samples;
        // Require thin-rule background contrast on at least one side (>= 70%) and both sides on average (>= 50%).
        // This preserves rules bordering shaded header cells while rejecting solid photos and dark banners.
        if (Math.max(beforeRatio, afterRatio) < 0.70 || (beforeRatio + afterRatio) / 2 < 0.50) {
            continue;
        }
        accepted.push({
            coord: (band.first + band.last) / 2,
            start: band.start,
            end: band.end,
        });
        if (accepted.length >= RASTER_RULE_LIMITS.maxVectors) return [];
    }
    return accepted;
}

export function extractRasterRuleVectors(canvas, geometry) {
    if (!canvas || !geometry?.pageWidth || !geometry?.pageHeight) return [];
    const { width, height } = canvas;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 32 || height < 32) return [];
    if (width * height > RASTER_RULE_LIMITS.maxPixels) return [];

    const ctx = canvas.getContext?.('2d');
    if (!ctx) return [];
    const pixels = ctx.getImageData(0, 0, width, height)?.data;
    if (!pixels) return [];

    const mask = buildRuleMask(pixels, width, height);
    const maxDim = Math.max(width, height);
    const maxThickness = Math.max(6, Math.min(10, Math.round(maxDim / 200)));
    const minHorizLen = Math.max(48, Math.floor(width * 0.06));
    const minVertLen = Math.max(28, Math.floor(height * 0.025));

    const horiz = scanAxisRules({
        along: height,
        across: width,
        getMask: (y, x) => mask[y * width + x],
        minLength: minHorizLen,
        maxThickness,
        maxGap: 2,
    });
    const vert = scanAxisRules({
        along: width,
        across: height,
        getMask: (x, y) => mask[y * width + x],
        minLength: minVertLen,
        maxThickness,
        maxGap: 2,
    });

    if (horiz.length + vert.length > RASTER_RULE_LIMITS.maxVectors) return [];

    const scaleX = width / geometry.pageWidth;
    const scaleY = height / geometry.pageHeight;
    const offsetX = geometry.x || 0;
    const offsetY = geometry.y || 0;
    const vectors = [];

    for (const h of horiz) {
        const y = offsetY + h.coord / scaleY;
        vectors.push([offsetX + h.start / scaleX, y, offsetX + h.end / scaleX, y, true, false]);
    }
    for (const v of vert) {
        const x = offsetX + v.coord / scaleX;
        vectors.push([x, offsetY + v.start / scaleY, x, offsetY + v.end / scaleY, true, false]);
    }
    return vectors;
}
