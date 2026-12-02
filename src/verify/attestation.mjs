import { createHmac, timingSafeEqual } from 'node:crypto';
import { stableJson, sha256 } from '../core/crypto.mjs';

export const ATTESTATION_VERSION = 1;
export const ATTESTATION_ALGORITHM = 'HMAC-SHA256';

function resolveSigningKey(secretOrKeyring) {
    if (!secretOrKeyring) return null;
    if (typeof secretOrKeyring === 'string') {
        const key = Buffer.from(secretOrKeyring, 'utf8');
        return { keyId: sha256(key).slice(0, 16), key };
    }
    if (Buffer.isBuffer(secretOrKeyring)) {
        return { keyId: sha256(secretOrKeyring).slice(0, 16), key: secretOrKeyring };
    }
    if (secretOrKeyring.activeKeyId && secretOrKeyring.keys?.[secretOrKeyring.activeKeyId]) {
        const raw = secretOrKeyring.keys[secretOrKeyring.activeKeyId];
        return {
            keyId: secretOrKeyring.activeKeyId,
            key: Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8'),
        };
    }
    return null;
}

function resolveVerificationKey(secretOrKeyring, keyId) {
    if (!secretOrKeyring) return null;
    if (typeof secretOrKeyring === 'string') return Buffer.from(secretOrKeyring, 'utf8');
    if (Buffer.isBuffer(secretOrKeyring)) return secretOrKeyring;
    if (secretOrKeyring.keys && keyId && secretOrKeyring.keys[keyId]) {
        const raw = secretOrKeyring.keys[keyId];
        return Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
    }
    return null;
}

function attestationBody(attestation) {
    return {
        version: attestation.version,
        algorithm: attestation.algorithm,
        keyId: attestation.keyId,
        issuedAt: attestation.issuedAt,
        claimSha256: attestation.claimSha256,
        verdict: attestation.verdict,
        confidence: attestation.confidence,
        provider: attestation.provider,
        documentId: attestation.documentId,
        extractionFingerprint: attestation.extractionFingerprint,
        elementIds: attestation.elementIds,
        sourceDigests: attestation.sourceDigests,
    };
}

export function signAttestation(payload, secretOrKeyring) {
    const resolved = resolveSigningKey(secretOrKeyring);
    if (!resolved) {
        throw new Error('Cannot sign attestation without a valid signing key or keyring.');
    }
    const unsigned = {
        version: ATTESTATION_VERSION,
        algorithm: ATTESTATION_ALGORITHM,
        keyId: resolved.keyId,
        issuedAt: payload.issuedAt || new Date().toISOString(),
        claimSha256: payload.claimSha256 || sha256(String(payload.claim || '').trim()),
        verdict: payload.verdict,
        confidence: Number(Number(payload.confidence ?? 0).toFixed(4)),
        provider: payload.provider,
        documentId: payload.documentId,
        extractionFingerprint: payload.extractionFingerprint,
        elementIds: [...(payload.elementIds || [])].sort(),
        sourceDigests: [...(payload.sourceDigests || [])].sort(),
    };
    const mac = createHmac('sha256', resolved.key)
        .update(stableJson(unsigned))
        .digest('base64url');
    return { ...unsigned, signature: mac };
}

export function verifyAttestation(attestation, secretOrKeyring, options = {}) {
    if (!attestation || typeof attestation !== 'object') {
        return { valid: false, reason: 'missing_attestation' };
    }
    if (attestation.version !== ATTESTATION_VERSION || attestation.algorithm !== ATTESTATION_ALGORITHM) {
        return { valid: false, reason: 'unsupported_attestation_version' };
    }
    if (typeof attestation.signature !== 'string' || !attestation.signature) {
        return { valid: false, reason: 'missing_signature' };
    }
    const key = resolveVerificationKey(secretOrKeyring, attestation.keyId);
    if (!key) {
        return { valid: false, reason: 'unknown_signing_key' };
    }
    const expected = createHmac('sha256', key)
        .update(stableJson(attestationBody(attestation)))
        .digest();
    let provided;
    try {
        provided = Buffer.from(attestation.signature, 'base64url');
    } catch {
        return { valid: false, reason: 'malformed_signature' };
    }
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
        return { valid: false, reason: 'invalid_signature' };
    }
    if (options.claim !== undefined) {
        const claimHash = sha256(String(options.claim).trim());
        if (claimHash !== attestation.claimSha256) {
            return { valid: false, reason: 'claim_mismatch' };
        }
    }
    if (options.requireSupported && attestation.verdict !== 'supported') {
        return { valid: false, reason: `verdict_${attestation.verdict}` };
    }
    if (Number.isFinite(options.maxAgeMs) && attestation.issuedAt) {
        const age = Date.now() - Date.parse(attestation.issuedAt);
        if (!Number.isFinite(age) || age > options.maxAgeMs) {
            return { valid: false, reason: 'attestation_expired' };
        }
    }
    return {
        valid: true,
        reason: null,
        verdict: attestation.verdict,
        confidence: attestation.confidence,
        provider: attestation.provider,
        documentId: attestation.documentId,
        extractionFingerprint: attestation.extractionFingerprint,
        elementIds: attestation.elementIds,
    };
}
