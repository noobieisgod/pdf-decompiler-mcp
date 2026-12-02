import { PdfDecompilerError } from '../../core/errors.mjs';

export function createGeminiDecisionsProvider(options = {}) {
    const endpoint = options.endpoint || process.env.GEMINI_DECISIONS_ENDPOINT || 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
    const model = options.model || 'gemini-decisions';
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    return {
        name: 'gemini-decisions',
        async verify({ claim, sources, threshold = 0.75, signal = null }) {
            const apiKey = options.apiKey || process.env.GEMINI_API_KEY;
            if (!apiKey) {
                throw new PdfDecompilerError('verifier_unconfigured', 'Gemini Decisions verifier requires GEMINI_API_KEY.');
            }
            const prompt = [
                'Verify whether the CLAIM is strictly supported by the CITED_SOURCES.',
                'Return strict JSON: {"verdict":"supported"|"unsubstantiated"|"contradicted","confidence":0.0-1.0,"rationale":"..."}',
                `CLAIM: ${claim}`,
                `CITED_SOURCES:\n${sources.map(s => `[${s.elementId} p.${s.page}] ${s.text}`).join('\n---\n').slice(0, 12000)}`,
            ].join('\n\n');
            const response = await fetchImpl(`${endpoint}?key=${encodeURIComponent(apiKey)}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { responseMimeType: 'application/json', temperature: 0 },
                }),
                signal,
            });
            if (!response.ok) {
                throw new PdfDecompilerError('verifier_request_failed', `Gemini Decisions returned HTTP ${response.status}.`);
            }
            const payload = await response.json();
            const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
            const parsed = JSON.parse(text);
            const confidence = Number(parsed.confidence ?? 0);
            const verdict = parsed.verdict === 'supported' && confidence < threshold ? 'unsubstantiated' : (parsed.verdict || 'unsubstantiated');
            return {
                verdict,
                confidence: Number(confidence.toFixed(4)),
                provider: 'gemini-decisions',
                model,
                rationale: String(parsed.rationale || 'Evaluated by Gemini Decisions adapter.'),
                findings: [],
            };
        },
    };
}

export function createOpenAiCompatProvider(options = {}) {
    const endpoint = options.endpoint || process.env.OPENAI_VERIFY_ENDPOINT || 'https://api.openai.com/v1/chat/completions';
    const model = options.model || process.env.OPENAI_VERIFY_MODEL || 'gpt-4o-mini';
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    return {
        name: 'openai-compat',
        async verify({ claim, sources, threshold = 0.75, signal = null }) {
            const apiKey = options.apiKey || process.env.OPENAI_API_KEY;
            if (!apiKey) {
                throw new PdfDecompilerError('verifier_unconfigured', 'OpenAI-compatible verifier requires OPENAI_API_KEY.');
            }
            const response = await fetchImpl(endpoint, {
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
                            content: `CLAIM: ${claim}\n\nCITED_SOURCES:\n${sources.map(s => `[${s.elementId} p.${s.page}] ${s.text}`).join('\n---\n').slice(0, 12000)}`,
                        },
                    ],
                }),
                signal,
            });
            if (!response.ok) {
                throw new PdfDecompilerError('verifier_request_failed', `OpenAI-compatible verifier returned HTTP ${response.status}.`);
            }
            const payload = await response.json();
            const content = payload?.choices?.[0]?.message?.content || '{}';
            const parsed = JSON.parse(content);
            const confidence = Number(parsed.confidence ?? 0);
            const verdict = parsed.verdict === 'supported' && confidence < threshold ? 'unsubstantiated' : (parsed.verdict || 'unsubstantiated');
            return {
                verdict,
                confidence: Number(confidence.toFixed(4)),
                provider: 'openai-compat',
                model: payload.model || model,
                rationale: String(parsed.rationale || 'Evaluated by OpenAI-compatible verifier.'),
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
