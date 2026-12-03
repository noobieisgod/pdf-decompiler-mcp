import { PdfDecompilerError } from '../core/errors.mjs';

const TOKEN_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]|[[\p{L}\p{N}]--[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]]+/gv;
const MAX_PHRASE_TOKENS = 64;
export const BM25_INDEX_VERSION = 5;
export const BM25_SEARCH_REVISION = 6;

const FIELD_BOOSTS = Object.freeze({
    heading: 1.2,
    outline: 1.15,
    table: 1.05,
    metadata: 1.0,
    block: 1.0,
    figure: 1.0,
    annotation: 1.0,
    link: 1.0,
});

const pageStatsCache = new WeakMap();
const pageOccurrences = new WeakMap();

export function tokenize(value) {
    return String(value || '').normalize('NFKC').toLocaleLowerCase('und').match(TOKEN_PATTERN) || [];
}

function getPageStats(index) {
    let cached = pageStatsCache.get(index);
    if (cached) return cached;
    const pageDf = Object.create(null);
    const pageLengths = new Map();

    for (const doc of index.documents) {
        pageLengths.set(doc.page, (pageLengths.get(doc.page) || 0) + doc.length);
    }
    if (index.postings) {
        for (const [tok, postingList] of Object.entries(index.postings)) {
            const seenPages = new Set();
            for (const [docIdx] of postingList) {
                const page = index.documents[docIdx]?.page;
                if (page !== undefined && !seenPages.has(page)) {
                    seenPages.add(page);
                    pageDf[tok] = (pageDf[tok] || 0) + 1;
                }
            }
        }
    } else {
        const pageSeen = new Map();
        for (const doc of index.documents) {
            let seen = pageSeen.get(doc.page);
            if (!seen) {
                seen = new Set();
                pageSeen.set(doc.page, seen);
            }
            for (const tok of Object.keys(doc.positions || {})) {
                if (!seen.has(tok)) {
                    seen.add(tok);
                    pageDf[tok] = (pageDf[tok] || 0) + 1;
                }
            }
        }
    }
    const numPages = Math.max(1, pageLengths.size);
    let totalLen = 0;
    for (const length of pageLengths.values()) totalLen += length;
    cached = {
        numPages,
        pageDf,
        pageLengths,
        avgPageLen: Math.max(1, totalLen / numPages),
    };
    pageStatsCache.set(index, cached);
    return cached;
}

export function citeMatchingTableCell(result, elements, queryTokens, phrase) {
    const narrow = citation => {
        const table = elements.get(citation.elementId);
        if (table?.type !== 'table' || !queryTokens.length) return citation;
        let matched = null;
        for (const cell of table.cells) {
            if (!cell.text) continue;
            const tokens = tokenize(cell.text);
            const matches = phrase
                ? tokens.some((token, start) => token === queryTokens[0] && queryTokens.every((term, offset) => tokens[start + offset] === term))
                : queryTokens.every(term => tokens.includes(term));
            if (!matches) continue;
            if (matched) return citation;
            matched = cell;
        }
        return matched?.bbox ? { ...citation, bbox: matched.bbox } : citation;
    };
    const citation = narrow(result.citation);
    const citations = result.citations?.map(value => value === result.citation ? citation : narrow(value));
    return { ...result, citation, citations };
}

function searchable(element) {
    if (element.type === 'table') return element.text || '';
    if (element.type === 'figure') return element.caption || '';
    return element.text || '';
}

function flattenOutline(items, out = []) {
    for (const entry of items || []) {
        if (!entry) continue;
        out.push(entry);
        if (Array.isArray(entry.items) && entry.items.length) {
            flattenOutline(entry.items, out);
        }
    }
    return out;
}

export function buildBm25(model) {
    const metadataText = Object.entries(model.metadata || {}).map(([key, value]) => `${key}: ${value}`).join('\n');
    const flatOutline = flattenOutline(model.outline || []);
    const supplemental = [
        metadataText && {
            id: 'metadata:document',
            page: 1,
            type: 'metadata',
            role: 'metadata',
            readingOrder: -2,
            text: metadataText,
            citation: { documentId: model.documentId, extractionFingerprint: model.extractionFingerprint, pageId: 'page:1', elementId: 'metadata:document', bbox: null },
        },
        ...flatOutline.map((entry, index) => ({
            id: `outline:${index + 1}`,
            page: Number(entry.page || 1),
            type: 'outline',
            role: 'outline',
            readingOrder: -1,
            text: entry.title || '',
            citation: { documentId: model.documentId, extractionFingerprint: model.extractionFingerprint, pageId: `page:${Number(entry.page || 1)}`, elementId: `outline:${index + 1}`, bbox: null },
        })),
    ].filter(Boolean);
    const canonicalElements = [...model.elements].sort((a, b) => a.page - b.page || a.readingOrder - b.readingOrder || a.id.localeCompare(b.id));
    const canonicalIds = new Set(canonicalElements.map(element => element.id));
    const sourceElements = [...canonicalElements, ...supplemental];
    const documents = [];
    const indexedOffsets = new Map();
    const documentFrequency = new Map();
    const postings = Object.create(null);
    let tokenCount = 0;
    for (const [offset, element] of sourceElements.entries()) {
        const text = searchable(element);
        const tokens = tokenize(text);
        if (!tokens.length) continue;
        const positions = Object.create(null);
        for (let i = 0; i < tokens.length; i += 1) {
            const token = tokens[i];
            (positions[token] ||= []).push(i);
        }
        const docIdx = documents.length;
        for (const [token, posList] of Object.entries(positions)) {
            documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
            (postings[token] ||= []).push([docIdx, posList]);
        }
        indexedOffsets.set(offset, docIdx);
        documents.push({
            id: element.id,
            page: element.page,
            type: element.type,
            role: element.role || null,
            readingOrder: element.readingOrder,
            text,
            citation: element.citation,
            length: tokens.length,
        });
        tokenCount += tokens.length;
    }
    for (const [offset, index] of indexedOffsets) {
        const element = sourceElements[offset];
        if (!canonicalIds.has(element.id)) continue;
        const context = [offset - 1, offset, offset + 1].flatMap(neighbor => {
            const candidate = sourceElements[neighbor];
            if (candidate?.page !== element.page || !canonicalIds.has(candidate.id)) return [];
            if (indexedOffsets.has(neighbor)) return [indexedOffsets.get(neighbor)];
            const text = searchable(candidate);
            return text ? [text] : [];
        });
        if (context.length > 1) documents[index].context = context;
    }
    const sortedPostings = Object.fromEntries(Object.entries(postings).sort(([a], [b]) => a.localeCompare(b)));
    return {
        version: BM25_INDEX_VERSION,
        averageLength: tokenCount / Math.max(1, documents.length),
        documentFrequency: Object.fromEntries([...documentFrequency.entries()].sort(([a], [b]) => a.localeCompare(b))),
        postings: sortedPostings,
        documents,
    };
}

function hasPosition(positions, target) {
    let start = 0;
    let end = positions.length;
    while (start < end) {
        const middle = (start + end) >>> 1;
        if (positions[middle] < target) start = middle + 1;
        else end = middle;
    }
    return positions[start] === target;
}

function selectAnchorPosition(docPositions, matchedTerms, termWeights) {
    let bestWeight = -1;
    let bestPosition = Infinity;
    for (const token of matchedTerms) {
        const pos = docPositions.get(token)?.[0];
        if (pos === undefined) continue;
        const weight = termWeights?.get(token) ?? 0;
        if (weight > bestWeight + 1e-9 || (Math.abs(weight - bestWeight) <= 1e-9 && pos < bestPosition)) {
            bestWeight = weight;
            bestPosition = pos;
        }
    }
    return Number.isFinite(bestPosition) ? bestPosition : 0;
}

function snapWordBoundaryStart(text, start) {
    if (start <= 0) return 0;
    const prev = text[start - 1];
    if (/\s/.test(prev)) return start;
    const nextSpace = text.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace - start <= 20) return nextSpace + 1;
    return start;
}

function excerpt(index, document, docPositions, matchedTerms, phraseStart, limit, termWeights = null) {
    const text = phraseStart === null ? document.text : document.text.normalize('NFKC');
    if (text.length <= limit) {
        if (phraseStart !== null || !document.context || text.length === limit) return text;
        const center = document.context.findIndex(item => typeof item === 'number' && index.documents[item] === document);
        if (center < 0) return text;
        const neighbor = item => typeof item === 'number' ? index.documents[item].text : item;
        const before = document.context.slice(0, center).map(neighbor).join('\n');
        const after = document.context.slice(center + 1).map(neighbor).join('\n');
        const leading = Math.min(Math.floor(limit / 3), Math.max(0, limit - text.length - 1));
        const prefix = before && leading ? before.slice(-leading) + '\n' : '';
        const trailing = limit - prefix.length - text.length - 1;
        return prefix + text + (after && trailing > 0 ? '\n' + after.slice(0, trailing) : '');
    }

    const position = phraseStart ?? selectAnchorPosition(docPositions, matchedTerms, termWeights);
    const display = text.normalize('NFKC');
    const lower = display.toLocaleLowerCase('und');
    let tokenPosition = 0;
    for (const match of lower.matchAll(TOKEN_PATTERN)) {
        if (tokenPosition++ !== position) continue;
        let offset = match.index;
        if (lower.length !== display.length) {
            let start = 0;
            let end = display.length;
            while (start < end) {
                const middle = (start + end) >>> 1;
                if (display.slice(0, middle).toLocaleLowerCase('und').length < offset) start = middle + 1;
                else end = middle;
            }
            offset = start;
        }
        const rawStart = Math.max(0, Math.min(display.length - limit, offset - Math.floor(limit / 3)));
        const start = phraseStart === null ? snapWordBoundaryStart(display, rawStart) : rawStart;
        return display.slice(start, start + limit);
    }
    return display.slice(0, limit);
}

function fieldBoost(document) {
    if (document.role === 'heading') return FIELD_BOOSTS.heading;
    return FIELD_BOOSTS[document.type] || 1.0;
}

function searchResult(index, document, docPositions, matchedTerms, phraseStart, score, snippetChars, termWeights = null, extra = null) {
    return {
        id: document.id,
        page: document.page,
        type: document.type,
        readingOrder: document.readingOrder,
        score,
        ...(extra || {}),
        matchedTerms,
        snippet: excerpt(index, document, docPositions, matchedTerms, phraseStart, snippetChars, termWeights),
        citation: document.citation,
        citations: [document.citation],
        contributingElementIds: [document.id],
    };
}

export function searchBm25(index, query, options = {}) {
    const phraseTokens = tokenize(query);
    if (options.phrase && phraseTokens.length > MAX_PHRASE_TOKENS) {
        throw new PdfDecompilerError('invalid_input', `Phrase search supports up to ${MAX_PHRASE_TOKENS} tokens.`);
    }
    const queryTokens = [...new Set(phraseTokens)];
    if (!queryTokens.length) return [];
    const k1 = 1.2;
    const b = 0.75;
    const {
        total = index.documents.length,
        averageLength: meanLength = index.averageLength,
        documentFrequency = index.documentFrequency,
        pageStats: pooledPageStats = null,
    } = options.statistics || {};
    const averageLength = Math.max(1, meanLength);
    const localPageStats = getPageStats(index);
    const numPages = pooledPageStats?.numPages ?? localPageStats.numPages;
    const pageDf = pooledPageStats?.pageDf ?? localPageStats.pageDf;
    const avgPageLen = pooledPageStats?.avgPageLen ?? localPageStats.avgPageLen;
    const pageLengths = localPageStats.pageLengths;

    const termWeights = new Map();
    const queryWeights = queryTokens.map(token => {
        const elemDf = Object.hasOwn(documentFrequency, token) ? documentFrequency[token] : 0;
        const elemIdf = Math.log(1 + ((total - elemDf + 0.5) / (elemDf + 0.5)));
        const pDf = Object.hasOwn(pageDf, token) ? pageDf[token] : 0;
        const pageIdf = Math.log(1 + ((numPages - pDf + 0.5) / (pDf + 0.5)));
        termWeights.set(token, pageIdf);
        return [token, elemIdf, pageIdf];
    });

    const pageSet = options.pages ? new Set(options.pages) : null;
    const typeSet = options.elementTypes ? new Set(options.elementTypes) : null;
    const pageMatches = options.granularity === 'page' ? new Map() : null;
    const snippetChars = options.snippetChars || 500;
    const locateVisual = pageMatches && !options.phrase && /\b(?:figure|plot|chart|graph|legend)\b/i.test(query);

    // Accumulate candidate documents via inverted postings list in O(sum(df(q_i)))
    const candidates = new Map(); // docIdx -> { score, matchedTerms, positions: Map<token, number[]> }
    if (index.postings) {
        for (const [token, idf] of queryWeights) {
            const postingList = Object.hasOwn(index.postings, token) ? index.postings[token] : null;
            if (!postingList) continue;
            for (const [docIdx, posList] of postingList) {
                const document = index.documents[docIdx];
                if (!document) continue;
                if (pageSet && !pageSet.has(document.page)) continue;
                if (typeSet && !typeSet.has(document.type)) continue;
                let entry = candidates.get(docIdx);
                if (!entry) {
                    entry = { document, score: 0, matchedTerms: [], positions: new Map() };
                    candidates.set(docIdx, entry);
                }
                const frequency = posList.length;
                entry.matchedTerms.push(token);
                entry.positions.set(token, posList);
                const denominator = frequency + k1 * (1 - b + b * document.length / averageLength);
                entry.score += idf * ((frequency * (k1 + 1)) / denominator);
            }
        }
    } else {
        for (let docIdx = 0; docIdx < index.documents.length; docIdx += 1) {
            const document = index.documents[docIdx];
            if (pageSet && !pageSet.has(document.page)) continue;
            if (typeSet && !typeSet.has(document.type)) continue;
            let score = 0;
            const matchedTerms = [];
            const positions = new Map();
            for (const [token, idf] of queryWeights) {
                if (!Object.hasOwn(document.positions || {}, token)) continue;
                const posList = document.positions[token];
                const frequency = posList.length;
                matchedTerms.push(token);
                positions.set(token, posList);
                const denominator = frequency + k1 * (1 - b + b * document.length / averageLength);
                score += idf * ((frequency * (k1 + 1)) / denominator);
            }
            if (score > 0) candidates.set(docIdx, { document, score, matchedTerms, positions });
        }
    }

    const scoredCandidates = [];
    for (const entry of candidates.values()) {
        const { document, matchedTerms, positions } = entry;
        const score = entry.score * fieldBoost(document);
        if (score <= 0) continue;
        let phraseStart = null;
        let occurrences = 0;
        if ((options.phrase || (pageMatches && phraseTokens.length > 1 && phraseTokens.length <= MAX_PHRASE_TOKENS))
            && matchedTerms.length === queryTokens.length) {
            const firstPositions = positions.get(phraseTokens[0]) || [];
            for (const start of firstPositions) {
                if (!phraseTokens.every((token, offset) => offset === 0 || hasPosition(positions.get(token) || [], start + offset))) continue;
                phraseStart ??= start;
                occurrences += 1;
                if (!pageMatches) break;
            }
        }
        if (options.phrase && !occurrences) continue;
        if (pageMatches) {
            const pageMatch = pageMatches.get(document.page) || {
                occurrences: 0,
                termFreqs: new Map(),
                bestMatch: null,
            };
            if (locateVisual && document.type === 'figure'
                && /^(?:fig(?:ure)?\.?|chart|plate)\s+[A-Z]?\d+\b/i.test(document.text)) {
                (pageMatch.figures ??= []).push({ document, positions, phraseStart, score });
            }
            pageMatch.occurrences += occurrences;
            for (const term of matchedTerms) {
                const tf = positions.get(term)?.length || 0;
                pageMatch.termFreqs.set(term, (pageMatch.termFreqs.get(term) || 0) + tf);
            }
            const best = pageMatch.bestMatch;
            const isExact = phraseStart !== null;
            if (!best || (isExact && best.phraseStart === null) || (isExact === (best.phraseStart !== null) && score > best.score)) {
                pageMatch.bestMatch = { document, positions, matchedTerms, phraseStart, score };
            }
            pageMatches.set(document.page, pageMatch);
        } else {
            scoredCandidates.push({ document, positions, matchedTerms, phraseStart, score });
        }
    }

    if (pageMatches) {
        const rankedPages = [];
        for (const [page, pageMatch] of pageMatches.entries()) {
            const pLen = pageLengths.get(page) || avgPageLen;
            let idfCoverage = 0;
            let softPageBm25 = 0;
            for (const [term, tf] of pageMatch.termFreqs.entries()) {
                const pIdf = termWeights.get(term) || 0;
                idfCoverage += pIdf;
                const denom = tf + 0.4 * (0.7 + 0.3 * pLen / avgPageLen);
                softPageBm25 += pIdf * ((tf * 1.4) / denom);
            }
            const pageScore = idfCoverage * 2.0 + 0.5 * softPageBm25 + 0.35 * pageMatch.bestMatch.score;
            rankedPages.push({ pageMatch, pageScore });
        }
        return rankedPages
            .sort((a, b) => b.pageMatch.occurrences - a.pageMatch.occurrences
                || b.pageScore - a.pageScore
                || b.pageMatch.bestMatch.score - a.pageMatch.bestMatch.score
                || a.pageMatch.bestMatch.document.page - b.pageMatch.bestMatch.document.page)
            .map(({ pageMatch, pageScore }) => {
                const best = pageMatch.bestMatch;
                const box = best.document.citation?.bbox;
                // A hit in a caption continuation can surface its figure for a visual question.
                const nearby = box && best.document.type === 'block' && best.phraseStart === null
                    ? pageMatch.figures?.filter(item => {
                        const figure = item.document.citation?.bbox;
                        if (!figure) return false;
                        const gap = box.y - figure.y - figure.height;
                        const overlap = Math.min(box.x + box.width, figure.x + figure.width) - Math.max(box.x, figure.x);
                        return gap >= 0 && gap <= 28 && overlap >= Math.min(box.width, figure.width) / 2;
                    })
                    : null;
                const { document, positions, phraseStart, score } = nearby?.length === 1 ? nearby[0] : best;
                const result = searchResult(
                    index,
                    document,
                    positions,
                    [...pageMatch.termFreqs.keys()],
                    phraseStart,
                    pageScore,
                    snippetChars,
                    termWeights,
                    { pageScore, elementScore: score },
                );
                if (document !== best.document) result.snippet = document.text.slice(0, snippetChars);
                pageOccurrences.set(result, pageMatch.occurrences);
                return result;
            });
    }

    // Group adjacent elements BEFORE computing excerpts
    const grouped = [];
    for (const item of scoredCandidates.sort((a, b) => a.document.page - b.document.page || a.document.readingOrder - b.document.readingOrder || a.document.id.localeCompare(b.document.id))) {
        const previous = grouped.at(-1);
        if (previous && previous.document.page === item.document.page && previous.document.type !== 'metadata' && previous.document.type !== 'outline'
            && item.document.type !== 'metadata' && item.document.type !== 'outline' && item.document.readingOrder <= previous.lastReadingOrder + 1) {
            previous.score = Math.max(previous.score, item.score) + Math.min(previous.score, item.score) * 0.1;
            previous.matchedTerms = [...new Set([...previous.matchedTerms, ...item.matchedTerms])];
            previous.members.push(item);
            previous.lastReadingOrder = item.document.readingOrder;
            if (item.score > previous.bestMember.score) previous.bestMember = item;
        } else {
            grouped.push({ ...item, bestMember: item, members: [item], lastReadingOrder: item.document.readingOrder });
        }
    }
    grouped.sort((a, b) => b.score - a.score
        || a.bestMember.document.page - b.bestMember.document.page
        || a.bestMember.document.readingOrder - b.bestMember.document.readingOrder
        || a.bestMember.document.id.localeCompare(b.bestMember.document.id));

    const results = [];
    const seen = new Set();
    for (const group of grouped) {
        const anchor = group.bestMember;
        const primary = searchResult(index, anchor.document, anchor.positions, group.matchedTerms, anchor.phraseStart, group.score, snippetChars, termWeights);
        if (group.members.length > 1) {
            primary.contributingElementIds = group.members.map(m => m.document.id);
            primary.citations = group.members.map(m => m.document.citation);
            for (let i = 0; i < group.members.length && primary.snippet.length < snippetChars; i += 1) {
                const m = group.members[i];
                if (m === anchor) continue;
                const part = excerpt(index, m.document, m.positions, m.matchedTerms, m.phraseStart, snippetChars, termWeights);
                if (!primary.snippet.includes(part)) primary.snippet = `${primary.snippet}\n${part}`.slice(0, snippetChars);
            }
        }
        const key = `${primary.page}:${primary.snippet.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('und')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push(primary);
    }
    return results;
}

export function searchBm25AcrossDocuments(indexes, query, options = {}) {
    const tokens = [...new Set(tokenize(query))];
    let total = 0;
    let lengths = 0;
    const documentFrequency = Object.create(null);
    let totalPages = 0;
    let totalPageLengths = 0;
    const pooledPageDf = Object.create(null);
    for (const index of indexes) {
        total += index.documents.length;
        lengths += index.averageLength * index.documents.length;
        for (const token of tokens) {
            if (Object.hasOwn(index.documentFrequency, token)) {
                documentFrequency[token] = (documentFrequency[token] || 0) + index.documentFrequency[token];
            }
        }
        if (options.granularity === 'page') {
            const stats = getPageStats(index);
            totalPages += stats.numPages;
            totalPageLengths += stats.avgPageLen * stats.numPages;
            for (const token of tokens) {
                if (Object.hasOwn(stats.pageDf, token)) {
                    pooledPageDf[token] = (pooledPageDf[token] || 0) + stats.pageDf[token];
                }
            }
        }
    }
    const statistics = {
        total,
        averageLength: lengths / Math.max(1, total),
        documentFrequency,
        ...(options.granularity === 'page' ? {
            pageStats: {
                numPages: Math.max(1, totalPages),
                avgPageLen: Math.max(1, totalPageLengths / Math.max(1, totalPages)),
                pageDf: pooledPageDf,
            },
        } : {}),
    };
    return indexes.flatMap(index => searchBm25(index, query, { ...options, statistics })).sort((a, b) => {
        if (options.granularity === 'page') {
            const occDiff = (pageOccurrences.get(b) || 0) - (pageOccurrences.get(a) || 0);
            if (occDiff) return occDiff;
        }
        return b.score - a.score
            || (b.elementScore ?? 0) - (a.elementScore ?? 0)
            || a.page - b.page
            || a.readingOrder - b.readingOrder
            || a.id.localeCompare(b.id);
    });
}
