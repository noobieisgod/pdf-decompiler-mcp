#!/usr/bin/env node
/**
 * Opt-in Stop Hook for Claude Code / Codex / Cursor harnesses.
 *
 * Reads a JSON hook payload from stdin containing `response` (or `transcript`)
 * and verifies that every `<!-- pdf-decompiler-attestation: {...} -->` block
 * is cryptographically valid, bound to a claim present in the response, and
 * has verdict === "supported".
 *
 * When `PDF_DECOMPILER_REQUIRE_ATTESTATION=1` is set and the response contains
 * PDF citations (`block:P:E` / `table:P:E` / `page:N` / `doc_...`) without a
 * valid supported attestation, the hook blocks the response (exit code 2) so
 * the agent must call `pdf_verify_claim` or discard/revise the unsubstantiated
 * claim.
 */
import { sha256 } from '../../src/core/crypto.mjs';
import { verifyAttestation } from '../../src/verify/attestation.mjs';

const CANONICAL_CITATION_PATTERN = /\b(?:(?:block|table|figure|annotation|link):\d+:\d+|(?:block|table):p\d+|page:\d+|doc_[a-f0-9]{64})\b/;
const INLINE_CITATION_PARENS = /\s*\((?:(?:block|table|figure|annotation|link):\d+:\d+|(?:block|table):p\d+|page:\d+|doc_[a-f0-9]{64})(?:[\s,;]+(?:(?:block|table|figure|annotation|link):\d+:\d+|(?:block|table):p\d+|page:\d+|doc_[a-f0-9]{64}))*\)/g;
const ATTESTATION_COMMENT_PATTERN = /<!--\s*pdf-decompiler-attestation:\s*(\{[\s\S]*?\})\s*-->/g;

function normalizeText(value) {
    return String(value || '')
        .replace(INLINE_CITATION_PARENS, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function claimAppearsInResponse(visibleResponse, claimText) {
    const normClaim = normalizeText(claimText).toLowerCase();
    if (!normClaim) return false;
    const normResp = normalizeText(visibleResponse).toLowerCase();
    if (normResp.includes(normClaim)) return true;
    const bareClaim = normClaim.replace(/[.!?]+$/, '');
    return bareClaim.length > 0 && normResp.includes(bareClaim);
}

function resolveMatchingResponseClaim(visibleResponse, claimSha256) {
    if (!claimSha256 || !visibleResponse.trim()) return null;
    const candidates = new Set();
    const stripped = visibleResponse.replace(INLINE_CITATION_PARENS, '').trim();
    for (const base of [visibleResponse.trim(), stripped]) {
        if (!base) continue;
        candidates.add(base);
        for (const line of base.split(/\r?\n+/)) {
            const t = line.trim();
            if (t) candidates.add(t);
            for (const sent of t.split(/(?<=[.!?])\s+/)) {
                const s = sent.trim();
                if (s) candidates.add(s);
            }
        }
    }
    for (const candidate of candidates) {
        if (sha256(candidate) === claimSha256) return candidate;
    }
    return null;
}

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const rawInput = Buffer.concat(chunks).toString('utf8').trim();
if (!rawInput) process.exit(0);

let payload;
try {
    payload = JSON.parse(rawInput);
} catch {
    payload = { response: rawInput };
}

const text = String(payload.response || payload.last_assistant_message || payload.output || '');
const secret = process.env.PDF_DECOMPILER_ATTESTATION_KEY || '';
const allowUnsigned = process.env.PDF_DECOMPILER_ALLOW_UNSIGNED === '1';
const requireAttestation = process.env.PDF_DECOMPILER_REQUIRE_ATTESTATION === '1';
const rawMaxAge = process.env.PDF_DECOMPILER_ATTESTATION_MAX_AGE_MS;
const maxAgeMs = rawMaxAge !== undefined && rawMaxAge !== ''
    ? Number(rawMaxAge)
    : 24 * 60 * 60 * 1000;

const attestationBlocks = [];
for (const match of text.matchAll(ATTESTATION_COMMENT_PATTERN)) {
    try {
        attestationBlocks.push(JSON.parse(match[1]));
    } catch {
        attestationBlocks.push({ _malformed: true });
    }
}
const visibleResponse = text.replace(ATTESTATION_COMMENT_PATTERN, ' ').trim();

const failures = [];
const hasCitations = CANONICAL_CITATION_PATTERN.test(visibleResponse);

if (!secret && !allowUnsigned && (attestationBlocks.length > 0 || (requireAttestation && hasCitations))) {
    failures.push('PDF_DECOMPILER_ATTESTATION_KEY is unset; cannot verify claim attestation(s) (set PDF_DECOMPILER_ALLOW_UNSIGNED=1 only for local unsigned testing).');
}

if (requireAttestation && attestationBlocks.length === 0 && hasCitations) {
    failures.push('Response cites PDF elements without a signed pdf_verify_claim attestation.');
}

for (const [index, entry] of attestationBlocks.entries()) {
    if (entry._malformed) {
        failures.push(`Attestation #${index + 1} is malformed JSON.`);
        continue;
    }
    const att = entry?.attestation && typeof entry.attestation === 'object' ? entry.attestation : entry;
    if (att.verdict !== 'supported') {
        failures.push(`Attestation #${index + 1} has verdict "${att.verdict}" (must be "supported"). Discard or revise this claim.`);
        continue;
    }
    const explicitClaim = typeof entry?.claim === 'string'
        ? entry.claim
        : (typeof payload.claim === 'string' ? payload.claim : null);
    let attClaim = explicitClaim ? explicitClaim.trim() : null;
    if (attClaim) {
        if (!claimAppearsInResponse(visibleResponse, attClaim)) {
            failures.push(`Attestation #${index + 1} claim does not appear in the assistant response text.`);
            continue;
        }
    } else {
        attClaim = resolveMatchingResponseClaim(visibleResponse, att.claimSha256);
        if (!attClaim) {
            failures.push(`Attestation #${index + 1} could not be matched to any claim in the assistant response text.`);
            continue;
        }
    }

    if (secret) {
        const checked = verifyAttestation(att, {
            key: secret,
            claim: attClaim,
            requireSupported: true,
            maxAgeMs,
        });
        if (!checked.valid) {
            failures.push(`Attestation #${index + 1} failed cryptographic verification (${checked.reason}).`);
        }
    }
}

if (failures.length > 0) {
    process.stdout.write(JSON.stringify({
        decision: 'block',
        reason: `Verifiable Claim Gate blocked response:\n- ${failures.join('\n- ')}`,
    }));
    process.exit(2);
}

process.exit(0);
