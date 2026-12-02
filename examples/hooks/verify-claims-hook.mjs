#!/usr/bin/env node
/**
 * Opt-in Stop Hook for Claude Code / Codex / Cursor harnesses.
 *
 * Reads a JSON hook payload from stdin containing `response` (or `transcript`)
 * and verifies that every `<!-- attestation: {...} -->` block (or inline JSON
 * attestation) is cryptographically valid and has verdict === "supported".
 *
 * When `PDF_DECOMPILER_REQUIRE_ATTESTATION=1` is set and the response contains
 * PDF citations (`page:N` / `block:` / `table:`) without a valid supported
 * attestation, the hook blocks the response (exit code 2) so the agent must
 * call `pdf_verify_claim` or discard/revise the unsubstantiated claim.
 */
import { verifyAttestation } from '../../src/verify/attestation.mjs';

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
const requireAttestation = process.env.PDF_DECOMPILER_REQUIRE_ATTESTATION === '1';

const attestationBlocks = [];
const pattern = /<!--\s*pdf-decompiler-attestation:\s*(\{[\s\S]*?\})\s*-->/g;
for (const match of text.matchAll(pattern)) {
    try {
        attestationBlocks.push(JSON.parse(match[1]));
    } catch {
        attestationBlocks.push({ _malformed: true });
    }
}

const failures = [];
if (requireAttestation && attestationBlocks.length === 0 && /\b(?:page:\d+|block:p\d+|table:p\d+|doc_[a-f0-9]{64})\b/.test(text)) {
    failures.push('Response cites PDF elements without a signed pdf_verify_claim attestation.');
}

for (const [index, att] of attestationBlocks.entries()) {
    if (att._malformed) {
        failures.push(`Attestation #${index + 1} is malformed JSON.`);
        continue;
    }
    if (att.verdict !== 'supported') {
        failures.push(`Attestation #${index + 1} has verdict "${att.verdict}" (must be "supported"). Discard or revise this claim.`);
        continue;
    }
    if (secret) {
        const checked = verifyAttestation(att, secret, { requireSupported: true });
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
