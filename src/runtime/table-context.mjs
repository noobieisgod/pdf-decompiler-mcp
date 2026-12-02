import { unionBBoxes } from '../model/geometry.mjs';
import { tokenize } from '../search/bm25.mjs';

const UNITS_PATTERN = /\(\s*(?:in\s+|dollars\s+in\s+|\$\s*in\s+)?(?:millions|thousands|billions|hundreds|'000)\b|\b(?:in\s+millions|in\s+thousands|in\s+billions|amounts\s+in\s+(?:millions|thousands|billions))\b/i;

function horizontallyOverlaps(blockBox, tableBox, pad = 24) {
    if (!blockBox || !tableBox) return false;
    return blockBox.x + blockBox.width >= tableBox.x - pad
        && blockBox.x <= tableBox.x + tableBox.width + pad;
}

function looksLikeTitleBlock(text) {
    if (!text) return false;
    const singleLine = text.replace(/\s+/g, ' ').trim();
    if (!singleLine || singleLine.length > 120) return false;
    if (UNITS_PATTERN.test(singleLine)) return false;
    const words = singleLine.split(/\s+/);
    if (words.length > 14) return false;
    if (/[.;!?]$/.test(singleLine) && words.length > 8) return false;
    return true;
}

export function findMatchingTableRowIndexes(table, queryTokens, phrase = false, maxRows = 5) {
    if (!table?.rows?.length || !queryTokens?.length) return [];
    const startRow = Math.min(table.headerRows || 0, table.rows.length);
    const matched = [];
    for (let index = startRow; index < table.rows.length; index += 1) {
        const rowText = table.rows[index].filter(Boolean).join(' ');
        if (!rowText) continue;
        const tokens = tokenize(rowText);
        const hit = phrase
            ? tokens.some((token, pos) => token === queryTokens[0] && queryTokens.every((term, offset) => tokens[pos + offset] === term))
            : queryTokens.every(term => tokens.includes(term));
        if (hit) {
            matched.push(index);
            if (matched.length >= maxRows) break;
        }
    }
    return matched;
}

export function buildTableContext(table, pageElements, matchedRowIndexes = null) {
    if (table?.type !== 'table' || !table.bbox) return null;
    const aboveBlocks = (pageElements || [])
        .filter(el => el.type === 'block' && el.page === table.page && el.bbox && el.text?.trim())
        .filter(el => {
            const bottom = el.bbox.y + el.bbox.height;
            const gap = table.bbox.y - bottom;
            return gap >= -4 && gap <= 85 && horizontallyOverlaps(el.bbox, table.bbox);
        })
        .sort((a, b) => (b.bbox.y + b.bbox.height) - (a.bbox.y + a.bbox.height));

    const precedingTableBottom = (pageElements || [])
        .filter(el => el.type === 'table' && el.id !== table.id && el.page === table.page && el.bbox && (el.bbox.y + el.bbox.height) <= table.bbox.y + 1)
        .reduce((max, el) => Math.max(max, el.bbox.y + el.bbox.height), -Infinity);

    let units = null;
    let title = null;
    const usedBlocks = [];
    let anchorTop = table.bbox.y;

    for (const block of aboveBlocks) {
        if (usedBlocks.length >= 4) break;
        const blockBottom = block.bbox.y + block.bbox.height;
        if (blockBottom <= precedingTableBottom + 1) break;
        if (anchorTop - blockBottom > 34) break;
        const text = block.text.replace(/\s+/g, ' ').trim();
        if (!units && UNITS_PATTERN.test(text) && text.length <= 140) {
            units = text;
            usedBlocks.push(block);
            anchorTop = block.bbox.y;
            continue;
        }
        if (!title && looksLikeTitleBlock(text)) {
            title = text;
            usedBlocks.push(block);
            anchorTop = block.bbox.y;
            if (units) break;
            continue;
        }
        anchorTop = block.bbox.y;
    }

    const headers = table.headerRows > 0
        ? table.rows.slice(0, Math.min(table.headerRows, 3))
        : [];
    const matchedRows = Array.isArray(matchedRowIndexes) && matchedRowIndexes.length
        ? matchedRowIndexes
            .filter(idx => Number.isInteger(idx) && idx >= 0 && idx < table.rows.length)
            .slice(0, 5)
            .map(idx => ({ rowNumber: idx + 1, cells: table.rows[idx] }))
        : undefined;

    if (!title && !units && !headers.length && !matchedRows?.length) return null;

    const sourceBbox = unionBBoxes([table.bbox, ...usedBlocks.map(block => block.bbox)]) || table.bbox;
    return {
        title,
        units,
        headers,
        ...(matchedRows ? { matchedRows } : {}),
        contextElementIds: usedBlocks.map(block => block.id),
        sourceBbox,
    };
}
