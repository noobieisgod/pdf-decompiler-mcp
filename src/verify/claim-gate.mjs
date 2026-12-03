import { sha256 } from '../core/crypto.mjs';
import { PdfDecompilerError } from '../core/errors.mjs';
import { buildTableContext } from '../runtime/table-context.mjs';
import { signAttestation } from './attestation.mjs';
import { runDeterministicVerification } from './deterministic.mjs';
import { createJevProvider } from './providers/jev.mjs';
import { createGeminiDecisionsProvider, createOpenAiCompatProvider } from './providers/adapters.mjs';

export function resolveProvider(providerName, options = {}) {
    if (options.providerInstance) return options.providerInstance;
    const name = providerName || 'deterministic';
    if (name === 'deterministic') return null;
    if (name === 'jev') return createJevProvider(options);
    if (name === 'gemini-decisions') return createGeminiDecisionsProvider(options);
    if (name === 'openai-compat') return createOpenAiCompatProvider(options);
    if (name === 'local-onnx') {
        throw new PdfDecompilerError(
            'invalid_input',
            "Verification provider 'local-onnx' has been removed because no bundled NLI model is shipped; use 'deterministic', 'jev', 'gemini-decisions', or 'openai-compat'.",
        );
    }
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
    allowRemote = false,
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
    const effectiveThreshold = Number.isFinite(Number(threshold)) ? Number(threshold) : 0.75;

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

    const remoteAllowed = allowRemote === true
        || providerOptions?.allowRemote === true
        || process.env.PDF_DECOMPILER_VERIFY_ALLOW_REMOTE === '1';

    let effectiveProvider = provider || 'auto';
    if (effectiveProvider === 'auto') {
        effectiveProvider = (remoteAllowed && process.env.TYPESAFE_API_KEY) ? 'jev' : 'deterministic';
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

    // Stage 2: Semantic decision model (never short-circuited by Stage 1 heuristic findings when selected)
    if (effectiveProvider !== 'deterministic' && sources.length > 0) {
        const adapter = resolveProvider(effectiveProvider, providerOptions);
        const stage2 = await adapter.verify({
            claim: trimmedClaim,
            sources,
            threshold: effectiveThreshold,
            deterministicFindings: stage1.findings,
        });
        finalStage = 'semantic';
        finalProviderName = stage2.provider || effectiveProvider;
        finalModel = stage2.model || effectiveProvider;
        rationale = stage2.rationale;
        usage = stage2.usage || null;
        probabilities = stage2.probabilities || null;
        allFindings.push(...(stage2.findings || []));

        const stage2Confidence = Number(stage2.confidence ?? 0);
        let stage2Verdict = stage2.verdict || 'unsubstantiated';
        if (stage2Verdict === 'supported' && (!Number.isFinite(stage2Confidence) || stage2Confidence < effectiveThreshold)) {
            stage2Verdict = 'unsubstantiated';
            rationale = `${stage2.rationale || ''} Downgraded to unsubstantiated because confidence (${Number.isFinite(stage2Confidence) ? stage2Confidence.toFixed(4) : 'NaN'}) is below threshold (${effectiveThreshold}).`.trim();
        }
        finalVerdict = stage2Verdict;
        finalConfidence = Number.isFinite(stage2Confidence) ? Number(stage2Confidence.toFixed(4)) : 0;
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
