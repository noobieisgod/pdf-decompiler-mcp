import { PdfDecompilerError } from '../../core/errors.mjs';

export const DEFAULT_JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const DEFAULT_JEV_MODEL = 'jev-latest';

function formatSourcesForState(sources) {
    return sources.map(source => ({
        elementId: source.elementId,
        page: source.page,
        ...(source.tableContext?.title ? { tableTitle: source.tableContext.title } : {}),
        ...(source.tableContext?.units ? { tableUnits: source.tableContext.units } : {}),
        ...(source.tableContext?.headers?.length ? { tableHeaders: source.tableContext.headers } : {}),
        text: String(source.text || '').slice(0, 6000),
    }));
}

export function createJevProvider(options = {}) {
    const endpoint = options.endpoint || process.env.TYPESAFE_API_ENDPOINT || DEFAULT_JEV_ENDPOINT;
    const model = options.model || process.env.TYPESAFE_JEV_MODEL || DEFAULT_JEV_MODEL;
    const timeoutMs = options.timeoutMs || 15_000;
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    return {
        name: 'jev',
        async verify({ claim, sources, threshold = 0.75, signal = null }) {
            const apiKey = options.apiKey || process.env.TYPESAFE_API_KEY;
            if (!apiKey) {
                throw new PdfDecompilerError('verifier_unconfigured', 'TypeSafe AI Jev requires TYPESAFE_API_KEY.');
            }
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
            let response;
            try {
                response = await fetchImpl(endpoint, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${apiKey}`,
                    },
                    body: JSON.stringify({
                        model,
                        state: {
                            claim,
                            cited_sources: formatSourcesForState(sources),
                        },
                        questions: {
                            claim_supported: {
                                type: 'noul',
                                instructions: 'Is every factual assertion in claim completely supported by cited_sources, without invention or unsupported extrapolation?',
                            },
                            source_contradicts: {
                                type: 'noul',
                                instructions: 'Does cited_sources contradict any fact, number, sign, unit/scale, time period, or entity/scope in claim?',
                            },
                            unit_and_period_accurate: {
                                type: 'noul',
                                instructions: 'Do all numbers, scales/units (such as thousands vs millions vs billions, accounting negatives, and percentages), and time periods (years/quarters) in claim accurately match cited_sources including tableUnits and tableHeaders?',
                            },
                            scope_accurate: {
                                type: 'noul',
                                instructions: 'Does the entity, segment, geography, or scope described in claim accurately match cited_sources without conflating a segment with consolidated totals or vice versa?',
                            },
                        },
                    }),
                    signal: controller.signal,
                });
            } catch (error) {
                throw new PdfDecompilerError('verifier_request_failed', `TypeSafe AI Jev request failed: ${error.message}`);
            } finally {
                clearTimeout(timer);
            }
            if (!response.ok) {
                const detail = await response.text().catch(() => '');
                throw new PdfDecompilerError('verifier_request_failed', `TypeSafe AI Jev returned HTTP ${response.status}: ${detail.slice(0, 240)}`);
            }
            const payload = await response.json();
            const answers = payload.answers || {};
            const pSupported = Number(answers.claim_supported?.noul ?? 0);
            const pContradicts = Number(answers.source_contradicts?.noul ?? 0);
            const pUnitPeriod = Number(answers.unit_and_period_accurate?.noul ?? 1);
            const pScope = Number(answers.scope_accurate?.noul ?? 1);

            const findings = [];
            if (pUnitPeriod < 0.65) {
                findings.push({
                    code: 'jev_unit_or_period_risk',
                    severity: pUnitPeriod <= 0.35 ? 'contradiction' : 'warning',
                    message: `Jev unit/period accuracy probability is ${pUnitPeriod.toFixed(2)}.`,
                });
            }
            if (pScope < 0.65) {
                findings.push({
                    code: 'jev_scope_risk',
                    severity: pScope <= 0.35 ? 'contradiction' : 'warning',
                    message: `Jev entity/scope accuracy probability is ${pScope.toFixed(2)}.`,
                });
            }
            if (pContradicts >= 0.5) {
                findings.push({
                    code: 'jev_contradiction_detected',
                    severity: 'contradiction',
                    message: `Jev contradiction probability is ${pContradicts.toFixed(2)}.`,
                });
            }

            let verdict = 'unsubstantiated';
            let confidence = pSupported;
            if (pContradicts >= 0.65 || (pUnitPeriod <= 0.35 && pSupported <= 0.5) || (pScope <= 0.35 && pSupported <= 0.5)) {
                verdict = 'contradicted';
                confidence = Math.max(pContradicts, 1 - Math.min(pSupported, pUnitPeriod, pScope));
            } else if (pSupported >= threshold && pContradicts <= 0.3 && pUnitPeriod >= 0.65 && pScope >= 0.65) {
                verdict = 'supported';
                confidence = Math.min(pSupported, pUnitPeriod, pScope);
            }

            return {
                verdict,
                confidence: Number(confidence.toFixed(4)),
                provider: 'jev',
                model: payload.model || model,
                rationale: `Jev probabilities: supported=${pSupported.toFixed(2)}, contradicts=${pContradicts.toFixed(2)}, unitPeriod=${pUnitPeriod.toFixed(2)}, scope=${pScope.toFixed(2)}.`,
                probabilities: {
                    claim_supported: pSupported,
                    source_contradicts: pContradicts,
                    unit_and_period_accurate: pUnitPeriod,
                    scope_accurate: pScope,
                },
                findings,
                usage: payload.usage || null,
            };
        },
    };
}
