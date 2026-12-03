export const MODEL = Object.freeze({
    repository: 'onnx-community/all-MiniLM-L6-v2-ONNX',
    revision: 'aff7a1dc4e8a1ea593e6ea21e95c22ef0a25966f',
    dtype: 'fp32',
    dimension: 384,
    pooling: 'mean',
    normalize: true,
    expectedBytes: 91_086_568,
    license: 'Apache-2.0',
    files: {
        'onnx/model.onnx': { bytes: 56_796, sha256: '2f019cf6217537cc4bfc7f5192f21dea1e18445177edaab0bc6163a813e5c7a1' },
        'onnx/model.onnx_data': { bytes: 90_261_504, sha256: '60c758432aa596c30a122942dfe594c457d4d713f890926f1c5f920bd496c8de' },
        'config.json': { bytes: 794, sha256: 'fe5da868b77bdb104140822a5af0837cb6450ad6de8ff3dfcc8dd44ddd3e3ae7' },
        'special_tokens_map.json': { bytes: 695, sha256: '5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a' },
        'tokenizer.json': { bytes: 533_808, sha256: '07805d116826679de90b4edeb2222269c4b8753bc0981be4399f732b2708e904' },
        'tokenizer_config.json': { bytes: 1_463, sha256: 'e10bb633ba0d7f69ed342ae7de607f36b39ce53b455fbda69c71700bf57e6f66' },
        'vocab.txt': { bytes: 231_508, sha256: '07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3' },
    },
});

const EMBEDDING_BATCH_SIZE = 32;

function dot(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return NaN;
    let sum = 0;
    for (let index = 0; index < a.length; index += 1) sum += a[index] * b[index];
    return sum;
}

export async function createEmbedder(config, cacheDirectory, injected = null) {
    if (injected) return injected;
    const { env, pipeline } = await import('@huggingface/transformers');
    env.cacheDir = cacheDirectory;
    env.allowRemoteModels = Boolean(config.semantic.allowDownload);
    env.allowLocalModels = true;
    if (!config.semantic.allowDownload) env.localModelPath = cacheDirectory;
    const extractor = await pipeline('feature-extraction', MODEL.repository, {
        revision: MODEL.revision,
        dtype: MODEL.dtype,
    });
    return async texts => {
        const tensor = await extractor(texts, { pooling: MODEL.pooling, normalize: MODEL.normalize });
        const values = tensor.tolist();
        if (values.some(vector => vector.length !== MODEL.dimension)) throw new Error('Unexpected semantic embedding dimension');
        return values;
    };
}

export async function buildSemanticIndex(model, embedder) {
    const rawElements = model.elements
        .map((element, originalIndex) => ({ element, text: String(element.text || element.caption || ''), originalIndex }))
        .filter(item => item.text.trim());
    // Length-sorted batching minimizes transformer padding waste across variable-length elements.
    const sorted = [...rawElements].sort((a, b) => a.text.length - b.text.length || a.originalIndex - b.originalIndex);
    const embeddingsByOriginal = new Map();
    for (let offset = 0; offset < sorted.length; offset += EMBEDDING_BATCH_SIZE) {
        const batch = sorted.slice(offset, offset + EMBEDDING_BATCH_SIZE);
        const embeddings = await embedder(batch.map(item => item.text));
        if (embeddings.length !== batch.length) throw new Error('Unexpected semantic embedding count');
        batch.forEach((item, index) => {
            const vec = embeddings[index];
            embeddingsByOriginal.set(item.originalIndex, vec instanceof Float32Array ? vec : Float32Array.from(vec));
        });
    }
    const documents = rawElements.map(({ element, text, originalIndex }) => ({
        id: element.id,
        page: element.page,
        type: element.type,
        readingOrder: element.readingOrder,
        citation: element.citation,
        text,
        embedding: embeddingsByOriginal.get(originalIndex),
    }));
    const dimension = documents[0]?.embedding?.length || MODEL.dimension;
    return { version: 2, model: MODEL, dimension, documents };
}

export async function searchSemantic(index, query, embedder, options = {}) {
    const [rawQueryEmbedding] = await embedder([query]);
    const queryEmbedding = rawQueryEmbedding instanceof Float32Array ? rawQueryEmbedding : Float32Array.from(rawQueryEmbedding);
    const pageSet = options.pages ? new Set(options.pages) : null;
    const typeSet = options.elementTypes ? new Set(options.elementTypes) : null;
    const minScore = Number.isFinite(options.minScore) ? options.minScore : 0.15;
    const snippetChars = options.snippetChars || 500;
    const results = [];
    for (const document of index.documents) {
        if (pageSet && !pageSet.has(document.page)) continue;
        if (typeSet && !typeSet.has(document.type)) continue;
        const score = dot(queryEmbedding, document.embedding);
        if (!Number.isFinite(score) || score < minScore) continue;
        results.push({
            id: document.id,
            page: document.page,
            type: document.type,
            readingOrder: document.readingOrder,
            score,
            matchedTerms: [],
            snippet: document.text.slice(0, snippetChars),
            citation: document.citation,
            citations: [document.citation],
            contributingElementIds: [document.id],
        });
    }
    return results.sort((a, b) => b.score - a.score || a.page - b.page || a.readingOrder - b.readingOrder || a.id.localeCompare(b.id));
}

export function reciprocalRankFusion(rankings, k = 60) {
    const combined = new Map();
    const memberToCanonical = new Map();
    for (const ranking of rankings) {
        const seenInRanking = new Set();
        for (let index = 0; index < ranking.length; index += 1) {
            const item = ranking[index];
            const members = item.contributingElementIds?.length ? item.contributingElementIds : [item.id];
            let key = item.id;
            for (const memberId of members) {
                if (memberToCanonical.has(memberId)) {
                    key = memberToCanonical.get(memberId);
                    break;
                }
            }
            if (seenInRanking.has(key)) continue;
            seenInRanking.add(key);
            const itemCitations = item.citations || (item.citation ? [item.citation] : []);
            const current = combined.get(key) || {
                ...item,
                score: 0,
                componentScores: [],
                citations: [],
                contributingElementIds: [],
            };
            const existingCitations = new Set(current.citations.map(c => `${c.pageId}:${c.elementId}`));
            for (const c of itemCitations) {
                if (!c) continue;
                const citationKey = `${c.pageId}:${c.elementId}`;
                if (!existingCitations.has(citationKey)) {
                    existingCitations.add(citationKey);
                    current.citations.push(c);
                }
            }
            current.score += 1 / (k + index + 1);
            current.componentScores.push(item.score);
            for (const memberId of members) {
                memberToCanonical.set(memberId, key);
                if (!current.contributingElementIds.includes(memberId)) current.contributingElementIds.push(memberId);
            }
            if (item.matchedTerms?.length && !current.matchedTerms?.length) {
                current.matchedTerms = item.matchedTerms;
                current.snippet = item.snippet;
            }
            combined.set(key, current);
        }
    }
    return [...combined.values()].sort((a, b) => b.score - a.score || a.page - b.page || a.readingOrder - b.readingOrder || a.id.localeCompare(b.id));
}
