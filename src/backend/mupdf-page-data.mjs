function clean(value) {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function getMupdfDocMetadata(mupdfDoc) {
    const metadata = {};
    const mappings = [
        ['info:Title', 'title'],
        ['info:Author', 'author'],
        ['info:Subject', 'subject'],
        ['info:Keywords', 'keywords'],
        ['info:Creator', 'creator'],
        ['info:CreationDate', 'creationDate'],
        ['info:ModDate', 'modDate'],
    ];
    for (const [sourceKey, outputKey] of mappings) {
        const value = clean(mupdfDoc.getMetaData(sourceKey));
        if (value) {
            metadata[outputKey] = value;
        }
    }
    return Object.keys(metadata).length ? metadata : null;
}

function mapOutlineItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
        return null;
    }
    return items.map((item) => {
        const output = { title: (item.title ?? '').trim() || 'Untitled' };
        if (typeof item.page === 'number' && Number.isFinite(item.page)) {
            output.page = item.page + 1;
        }
        const children = mapOutlineItems(item.down ?? item.items ?? null);
        if (children?.length) {
            output.items = children;
        }
        return output;
    });
}

export function getMupdfDocOutline(mupdfDoc) {
    try {
        const outline = mupdfDoc.loadOutline();
        return mapOutlineItems(outline);
    } catch {
        return null;
    }
}

export function readMupdfTableEvidence(document, pageNumber, viewport, selectBands) {
    const page = document.loadPage(pageNumber - 1);
    let structured;
    try {
        const [x, y, right, bottom] = page.getBounds();
        if (Math.abs(right - x - viewport.width) > 0.5 || Math.abs(bottom - y - viewport.height) > 0.5) return null;
        structured = page.toStructuredText('vectors,preserve-spans');
        const vectors = [];
        structured.walk({
            onVector: ([left, top, right, bottom], flags) => {
                if (!flags.isRectangle && !flags.isStroked) return;
                if (vectors.length >= 1024) throw new Error('Table geometry exceeds the vector limit');
                vectors.push([left - x, top - y, right - x, bottom - y]);
            },
        });
        const bands = selectBands(vectors);
        if (!bands.length) return null;
        const words = [];
        let glyphs = 0;
        let word;
        const flush = () => {
            if (word) words.push(word);
            word = null;
        };
        structured.walk({
            onChar(character, [, baseline], font, _size, [x1, y1, x2, y2, x3, y3, x4, y4]) {
                font.destroy();
                if (++glyphs > 50_000) throw new Error('Table geometry exceeds the glyph limit');
                if (/^\s$/u.test(character)) return flush();
                const left = Math.min(x1, x2, x3, x4) - x;
                const right = Math.max(x1, x2, x3, x4) - x;
                const top = Math.min(y1, y2, y3, y4) - y;
                const bottom = Math.max(y1, y2, y3, y4) - y;
                word ||= { text: '', baseline: baseline - y, box: [left, top, right, bottom] };
                word.text += character;
                const { box } = word;
                box[0] = Math.min(box[0], left);
                box[1] = Math.min(box[1], top);
                box[2] = Math.max(box[2], right);
                box[3] = Math.max(box[3], bottom);
            },
            endLine: flush,
        });
        return { vectors, bands, words };
    } finally {
        structured?.destroy();
        page.destroy();
    }
}
