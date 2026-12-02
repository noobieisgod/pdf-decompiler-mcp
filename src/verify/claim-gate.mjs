import { sha256 } from '../core/crypto.mjs';
import { PdfDecompilerError } from '../core/errors.mjs';
import { buildTableContext } from '../runtime/table-context.mjs';
import { signAttestation } from './attestation.mjs';
import { runDeterministicVerification } from './deterministic.mjs';
import { createJevProvider } from './providers/jev.mjs';
import { createGeminiDecisionsProvider, createLocalOnnxNliProvider, createOpenAiCompatProvider } from './providers/adapters.mjs';

export function resolveProvider(providerName, options = {}) {
    if (options.providerInstance) return options.providerInstance;
    const name = providerName || 'deterministic';
    if (name === 'deterministic') return null;
    if (name === 'jev') return createJevProvider(options);
    if (name === 'gemini-decisions') return createGeminiDecisionsProvider(options);
    if (name === 'openai-compat') return createOpenAiCompatProvider(options);
    if (name === 'local-onnx') return createLocalOnnxNliProvider(options);
    throw new PdfDecompilerError('invalid_input', `Unsupported verification provider: ${name}`);
}

export async function verifyClaimAgainstElements({
    claim,
    documentId,
    extractionFingerprint,
    elements,
    allModelElements = [],
    provider = 'auto',
    threshold = 0.75,
    keyring,
    providerOptions = {},
}) {
    const trimmedClaim = String(claim || '').trim();
    if (!trimmedClaim) {
        throw new PdfDecompilerError('invalid_input', 'Claim must be a non-empty string.');
    }
    if (!Array.isArray(elements) || !elements.length) {
        throw new PdfDecompilerError('invalid_input', 'At least one cited element is required for claim verification.');
    }

    const pageElementsCache = new Map();
    const elementsForPage = page => {
        if (!pageElementsCache.has(page)) {
            pageElementsCache.set(page, allModelElements.filter(el => el.page === page));
        }
        return pageElementsCache.get(page);
    };

    const sources = elements.map(element => {
        const tableContext = element.type === 'table' && allModelElements.length
            ? buildTableContext(element, elementsForPage(element.page))
            : null;
        return {
            elementId: element.id,
            page: element.page,
            type: element.type,
            text: element.text || element.caption || '',
            contentFingerprint: element.contentFingerprint || sha256(element.text || element.caption || ''),
            tableContext,
        };
    });

    const sourceDigests = sources.map(s => `${s.elementId}:${s.contentFingerprint}`);
    const verifiedElementIds = sources.map(s => s.elementId);

    // Stage 1: Always run deterministic structural, numeric, unit/scale, temporal, and derived-math checks
    const stage1 = runDeterministicVerification(trimmedClaim, sources);

    let effectiveProvider = provider;
    if (effectiveProvider === 'auto') {
        effectiveProvider = process.env.TYPESAFE_API_KEY ? 'jev' : 'deterministic';
    }

    let finalVerdict = stage1.status === 'pass' ? 'supported' : stage1.status === 'contradicted' ? 'contradicted' : 'unsubstantiated';
    let finalConfidence = stage1.confidence;
    let finalStage = 'deterministic';
    let finalProviderName = 'deterministic';
    let finalModel = 'deterministic-v1';
    let rationale = stage1.findings.length
        ? stage1.findings.map(f => f.message).join(' ')
        : `Deterministic check ${stage1.status} (lexicalOverlap=${stage1.extracted.lexicalOverlap}).`;
    const allFindings = [...stage1.findings];
    let usage = null;
    let probabilities = null;

    // Stage 2: Semantic decision model (runs if requested AND Stage 1 did not already prove a hard contradiction)
    if (effectiveProvider !== 'deterministic' && stage1.status !== 'contradicted') {
        const adapter = resolveProvider(effectiveProvider, providerOptions);
        const stage2 = await adapter.verify({
            claim: trimmedClaim,
            sources,
            threshold,
        });
        finalStage = 'semantic';
        finalProviderName = stage2.provider || effectiveProvider;
        finalModel = stage2.model || effectiveProvider;
        rationale = stage2.rationale;
        usage = stage2.usage || null;
        probabilities = stage2.probabilities || null;
        allFindings.push(...(stage2.findings || []));

        // Conservative fusion: if Stage 1 flagged ungrounded numbers, do not allow a weak semantic pass
        const hasUngroundedNumbers = stage1.findings.some(f => f.code === 'ungrounded_number');
        if (hasUngroundedNumbers && stage2.verdict === 'supported' && stage2.confidence < 0.9) {
            finalVerdict = 'unsubstantiated';
            finalConfidence = Math.min(stage2.confidence, 0.5);
            rationale = `${stage2.rationale} Downgraded because Stage 1 flagged ungrounded numeric claim(s).`;
        } else {
            finalVerdict = stage2.verdict;
            finalConfidence = stage2.confidence;
        }
    }

    const attestation = keyring ? signAttestation({
        claim: trimmedClaim,
        verdict: finalVerdict,
        confidence: finalConfidence,
        provider: finalProviderName,
        documentId,
        extractionFingerprint,
        elementIds: verifiedElementIds,
        sourceDigests,
    }, keyring) : null;

    return {
        claim: trimmedClaim,
        verdict: finalVerdict,
        confidence: finalConfidence,
        stage: finalStage,
        provider: finalProviderName,
        model: finalModel,
        rationale,
        findings: allFindings,
        verifiedElementIds,
        sourceDigests,
        ...(probabilities ? { probabilities } : {}),
        ...(usage ? { usage } : {}),
        ...(attestation ? { attestation } : {}),
    };
}
