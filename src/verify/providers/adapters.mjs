import { PdfDecompilerError } from '../../core/errors.mjs';

const VALID_VERDICTS = new Set(['supported', 'unsubstantiated', 'contradicted']);

function resolveTimeoutMs(options) {
    const raw = options?.timeoutMs ?? 15_000;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : 15_000;
}

function formatSourcesForPrompt(sources) {
    return sources.map(s => {
        const meta = [`[${s.elementId} p.${s.page}]`];
        if (s.tableContext?.title) meta.push(`Table Title: ${s.tableContext.title}`);
        if (s.tableContext?.units) meta.push(`Table Units: ${s.tableContext.units}`);
        if (s.tableContext?.headers?.length) {
            meta.push(`Table Headers: ${s.tableContext.headers.map(row => row.join(' | ')).join(' / ')}`);
        }
        return `${meta.join('\n')}\n${String(s.text || '')}`;
    }).join('\n---\n').slice(0, 12000);
}

function formatFindingsForPrompt(deterministicFindings) {
    if (!Array.isArray(deterministicFindings) || !deterministicFindings.length) return '';
    const lines = deterministicFindings.slice(0, 20).map(f => `- [${f.severity}] ${f.code}: ${f.message}`);
    return `\n\nSTAGE_1_DETERMINISTIC_FINDINGS (advisory):\n${lines.join('\n')}`;
}

function parseStrictVerdictJson(rawText, providerLabel, threshold) {
    if (typeof rawText !== 'string' || !rawText.trim()) {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} returned an empty response payload.`);
    }
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} returned invalid JSON.`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} response must be a JSON object.`);
    }
    if (typeof parsed.verdict !== 'string' || !VALID_VERDICTS.has(parsed.verdict)) {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} response missing valid verdict.`);
    }
    if (parsed.confidence === undefined || parsed.confidence === null || parsed.confidence === '') {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} response missing confidence field.`);
    }
    const confidence = Number(parsed.confidence);
    if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} response returned invalid confidence value.`);
    }
    const verdict = parsed.verdict === 'supported' && confidence < threshold
        ? 'unsubstantiated'
        : parsed.verdict;
    return {
        verdict,
        confidence: Number(confidence.toFixed(4)),
        rationale: String(parsed.rationale || `Evaluated by ${providerLabel}.`),
    };
}

async function fetchJsonWithTimeout(fetchImpl, url, init, timeoutMs, signal, providerLabel) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
        if (signal.aborted) controller.abort();
        else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
        const response = await fetchImpl(url, { ...init, signal: controller.signal });
        if (!response.ok) {
            throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} returned HTTP ${response.status}.`);
        }
        try {
            return await response.json();
        } catch {
            throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} returned invalid JSON response.`);
        }
    } catch (error) {
        if (error instanceof PdfDecompilerError) throw error;
        throw new PdfDecompilerError('verifier_request_failed', `${providerLabel} request failed: ${error.message}`);
    } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
    }
}

export function createGeminiDecisionsProvider(options = {}) {
    const endpoint = options.endpoint || process.env.GEMINI_DECISIONS_ENDPOINT || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const model = options.model || 'gemini-decisions';
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    return {
        name: 'gemini-decisions',
        async verify({ claim, sources, threshold = 0.75, deterministicFindings = [], signal = null }) {
            const apiKey = options.apiKey || process.env.GEMINI_API_KEY;
            if (!apiKey) {
                throw new PdfDecompilerError('verifier_unconfigured', 'Gemini Decisions verifier requires GEMINI_API_KEY.');
            }
            const prompt = [
                'Verify whether the CLAIM is strictly supported by the CITED_SOURCES.',
                'Return strict JSON: {"verdict":"supported"|"unsubstantiated"|"contradicted","confidence":0.0-1.0,"rationale":"..."}',
                `CLAIM: ${claim}`,
                `CITED_SOURCES:\n${formatSourcesForPrompt(sources)}${formatFindingsForPrompt(deterministicFindings)}`,
            ].join('\n\n');
            const payload = await fetchJsonWithTimeout(
                fetchImpl,
                `${endpoint}?key=${encodeURIComponent(apiKey)}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }],
                        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
                    }),
                },
                timeoutMs,
                signal,
                'Gemini Decisions',
            );
            const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
            const parsed = parseStrictVerdictJson(text, 'Gemini Decisions', threshold);
            return {
                ...parsed,
                provider: 'gemini-decisions',
                model,
                findings: [],
            };
        },
    };
}

export function createOpenAiCompatProvider(options = {}) {
    const endpoint = options.endpoint || process.env.OPENAI_VERIFY_ENDPOINT || 'https://api.openai.com/v1/chat/completions';
    const model = options.model || process.env.OPENAI_VERIFY_MODEL || 'gpt-4o-mini';
    const timeoutMs = resolveTimeoutMs(options);
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    return {
        name: 'openai-compat',
        async verify({ claim, sources, threshold = 0.75, deterministicFindings = [], signal = null }) {
            const apiKey = options.apiKey || process.env.OPENAI_API_KEY;
            if (!apiKey) {
                throw new PdfDecompilerError('verifier_unconfigured', 'OpenAI-compatible verifier requires OPENAI_API_KEY.');
            }
            const payload = await fetchJsonWithTimeout(
                fetchImpl,
                endpoint,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify({
                        model,
                        temperature: 0,
                        response_format: { type: 'json_object' },
                        messages: [
                            {
                                role: 'system',
                                content: 'You are a strict PDF claim verifier. Respond ONLY with JSON: {"verdict":"supported"|"unsubstantiated"|"contradicted","confidence":0..1,"rationale":"..."}',
                            },
                            {
                                role: 'user',
                                content: `CLAIM: ${claim}\n\nCITED_SOURCES:\n${formatSourcesForPrompt(sources)}${formatFindingsForPrompt(deterministicFindings)}`,
                            },
                        ],
                    }),
                },
                timeoutMs,
                signal,
                'OpenAI-compatible verifier',
            );
            const content = payload?.choices?.[0]?.message?.content;
            const parsed = parseStrictVerdictJson(content, 'OpenAI-compatible verifier', threshold);
            return {
                ...parsed,
                provider: 'openai-compat',
                model: payload.model || model,
                findings: [],
                usage: payload.usage || null,
            };
        },
    };
}

export function createLocalOnnxNliProvider(options = {}) {
    const classifierFactory = options.classifierFactory || null;
    const model = options.model || 'onnx-community/TinyLettuce-NLI';

    return {
        name: 'local-onnx',
        async verify({ claim, sources, threshold = 0.75 }) {
            if (!classifierFactory) {
                throw new PdfDecompilerError(
                    'verifier_unconfigured',
                    'Local ONNX NLI verifier requires a configured local NLI model or classifierFactory.',
                );
            }
            const classifier = await classifierFactory();
            const premise = sources.map(s => s.text).join('\n\n').slice(0, 4000);
            const scores = await classifier(premise, claim);
            const entail = Number(scores.entailment ?? 0);
            const contra = Number(scores.contradiction ?? 0);
            let verdict = 'unsubstantiated';
            let confidence = entail;
            if (contra >= 0.6) {
                verdict = 'contradicted';
                confidence = contra;
            } else if (entail >= threshold && contra < 0.25) {
                verdict = 'supported';
                confidence = entail;
            }
            return {
                verdict,
                confidence: Number(confidence.toFixed(4)),
                provider: 'local-onnx',
                model,
                rationale: `Local ONNX NLI scores: entailment=${entail.toFixed(2)}, contradiction=${contra.toFixed(2)}.`,
                findings: [],
            };
        },
    };
}
