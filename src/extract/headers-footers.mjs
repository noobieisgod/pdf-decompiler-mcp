import {
    FOOTER_ZONE_PT,
    HEADER_ZONE_PT,
    HF_MAX_WORDS,
    HF_Y_BUCKET,
} from '../config/constants.mjs';

function hfKey(item, pageHeight) {
    const headerZone = Math.max(HEADER_ZONE_PT, pageHeight * 0.085);
    const footerZone = Math.max(FOOTER_ZONE_PT, pageHeight * 0.085);
    const fromTop = item.yTop;
    const fromBottom = pageHeight - (item.yTop + (item.h || 0));
    if (fromTop < headerZone) {
        return `H${Math.round(fromTop / HF_Y_BUCKET)}`;
    }
    if (fromBottom < footerZone) {
        return `F${Math.round(Math.max(0, fromBottom) / HF_Y_BUCKET)}`;
    }
    return null;
}

function normalizeHFText(text) {
    const cleaned = text.trim().replace(/\d+/g, '#').replace(/\s+/g, ' ').toLowerCase();
    if (cleaned.length > 0 && /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(cleaned)) {
        return '#';
    }
    return cleaned;
}

export function hfSignature(item, pageHeight) {
    const key = hfKey(item, pageHeight);
    if (!key) {
        return null;
    }
    const norm = normalizeHFText(item.str);
    if (!norm) {
        return null;
    }
    return `${key}|${norm}`;
}

export function collectHFKeyPages(rawItems, pageHeight, pageIndex, keyPages) {
    for (const item of rawItems) {
        const sig = hfSignature(item, pageHeight);
        if (!sig) {
            continue;
        }
        if (!keyPages.has(sig)) {
            keyPages.set(sig, new Set());
        }
        keyPages.get(sig).add(pageIndex);
    }
}

export function collectHFSamples(rawItems, pageHeight, hfPositions, headerSamples, footerSamples) {
    let foundPageNums = false;
    for (const item of rawItems) {
        const sig = hfSignature(item, pageHeight);
        if (!sig || !hfPositions.has(sig)) {
            continue;
        }
        const [bucket] = sig.split('|');
        const text = item.str.trim();
        if (/^\d+$/.test(text)) {
            foundPageNums = true;
            continue;
        }
        if (text.split(/\s+/).length > HF_MAX_WORDS) {
            continue;
        }
        if (bucket.startsWith('H')) {
            headerSamples.add(text);
        } else if (bucket.startsWith('F')) {
            footerSamples.add(text);
        }
    }
    return foundPageNums;
}
