import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { DocumentManager } from '../src/runtime/document-manager.mjs';
import { createServer } from '../src/server/create-server.mjs';
import {
    createGeminiDecisionsProvider,
    createJevProvider,
    createLocalOnnxNliProvider,
    createOpenAiCompatProvider,
    runDeterministicVerification,
    signAttestation,
    verifyAttestation,
    verifyClaimAgainstElements,
} from '../src/verify/index.mjs';
import { buildSyntheticPdf } from './fixtures/generate-fixtures.mjs';
import { temporaryConfig } from './helpers.mjs';

test('Stage 1 deterministic verifier handles exact numbers, table unit scaling, derived math, and traps', () => {
    const sources = [{
        elementId: 'table:1:1',
        page: 1,
        text: 'Segment | FY2024 | FY2025\nNorth America | 100.0 | 125.0\nEMEA | 50.0 | (15.0)\nTotal Revenue | 150.0 | 110.0',
        tableContext: { title: 'Consolidated Revenue', units: '(in millions)', headers: [['Segment', 'FY2024', 'FY2025']] },
    }];

    // Exact match with table unit scale
    const ok = runDeterministicVerification('North America FY2025 revenue was $125.0 million.', sources);
    assert.equal(ok.status, 'pass');

    // Derived % change: (125 - 100) / 100 = 25%
    const derived = runDeterministicVerification('North America revenue grew 25% from FY2024 to FY2025.', sources);
    assert.equal(derived.status, 'pass');
    assert.ok(derived.findings.some(f => f.code === 'derived_math_verified'));

    // Trap 1: Wrong unit scale (billion instead of million)
    const wrongUnit = runDeterministicVerification('North America FY2025 revenue was $125.0 billion.', sources);
    assert.equal(wrongUnit.status, 'contradicted');
    assert.ok(wrongUnit.findings.some(f => f.code === 'unit_mismatch'));

    // Trap 2: Wrong year (2023 not in source)
    const wrongYear = runDeterministicVerification('North America FY2023 revenue was $125.0 million.', sources);
    assert.equal(wrongYear.status, 'contradicted');
    assert.ok(wrongYear.findings.some(f => f.code === 'year_mismatch'));

    // Trap 3: Accounting-negative sign flip (+15 million vs (15.0))
    const signFlip = runDeterministicVerification('EMEA FY2025 revenue was $15.0 million.', sources);
    assert.equal(signFlip.status, 'contradicted');
    assert.ok(signFlip.findings.some(f => f.code === 'sign_mismatch'));

    // Trap 4: Ungrounded fabricated number
    const fabricated = runDeterministicVerification('North America FY2025 revenue was $987.6 million.', sources);
    assert.equal(fabricated.status, 'unsubstantiated');
    assert.ok(fabricated.findings.some(f => f.code === 'ungrounded_number'));
});

test('HMAC-SHA256 attestations verify cleanly and reject tampering, claim mismatch, and wrong keys', () => {
    const secret = 'enterprise-signing-secret-v4';
    const att = signAttestation({
        claim: 'Revenue was $42.5 million.',
        verdict: 'supported',
        confidence: 0.96,
        provider: 'jev',
        documentId: `doc_${'a'.repeat(64)}`,
        extractionFingerprint: 'b'.repeat(64),
        elementIds: ['block:1:1'],
        sourceDigests: [`block:1:1:${'c'.repeat(64)}`],
    }, secret);

    const valid = verifyAttestation(att, secret, { claim: 'Revenue was $42.5 million.', requireSupported: true });
    assert.equal(valid.valid, true);
    assert.equal(valid.verdict, 'supported');

    // Tampered verdict fails signature
    assert.equal(verifyAttestation({ ...att, verdict: 'contradicted' }, secret).reason, 'invalid_signature');
    // Different claim fails claim_mismatch
    assert.equal(verifyAttestation(att, secret, { claim: 'Revenue was $99 million.' }).reason, 'claim_mismatch');
    // Wrong secret fails signature
    assert.equal(verifyAttestation(att, 'wrong-secret').reason, 'invalid_signature');
});

test('pluggable Stage 2 providers (Jev, Gemini Decisions, OpenAI-compat, local-ONNX) adhere to contract', async () => {
    const sources = [{ elementId: 'block:1:1', page: 1, text: 'FY2025 revenue was $42.5 million.' }];

    const jev = createJevProvider({
        apiKey: 'test-key',
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                model: 'jev-1.14.0',
                answers: {
                    claim_supported: { type: 'noul', noul: 0.97 },
                    source_contradicts: { type: 'noul', noul: 0.02 },
                    unit_and_period_accurate: { type: 'noul', noul: 0.96 },
                    scope_accurate: { type: 'noul', noul: 0.95 },
                },
                usage: { input_tokens: 100, output_tokens: 20 },
            }),
        }),
    });
    const jevRes = await jev.verify({ claim: 'FY2025 revenue was $42.5 million.', sources });
    assert.equal(jevRes.verdict, 'supported');
    assert.equal(jevRes.model, 'jev-1.14.0');

    const gemini = createGeminiDecisionsProvider({
        apiKey: 'test-gemini',
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                candidates: [{ content: { parts: [{ text: JSON.stringify({ verdict: 'contradicted', confidence: 0.91, rationale: 'Wrong year.' }) }] } }],
            }),
        }),
    });
    const geminiRes = await gemini.verify({ claim: 'FY2024 revenue was $42.5 million.', sources });
    assert.equal(geminiRes.verdict, 'contradicted');

    const openai = createOpenAiCompatProvider({
        apiKey: 'test-openai',
        fetchImpl: async () => ({
            ok: true,
            json: async () => ({
                model: 'gpt-4o-mini',
                choices: [{ message: { content: JSON.stringify({ verdict: 'supported', confidence: 0.88, rationale: 'Exact match.' }) } }],
            }),
        }),
    });
    const openaiRes = await openai.verify({ claim: 'FY2025 revenue was $42.5 million.', sources });
    assert.equal(openaiRes.verdict, 'supported');

    const localNli = createLocalOnnxNliProvider({
        classifierFactory: async () => async () => ({ entailment: 0.92, contradiction: 0.03 }),
    });
    const nliRes = await localNli.verify({ claim: 'FY2025 revenue was $42.5 million.', sources });
    assert.equal(nliRes.verdict, 'supported');
});

test('pdf_verify_claim MCP tool verifies claims, signs attestations, and rejects stale elementIds', async t => {
    const { root, config } = await temporaryConfig(null, { cacheMode: 'none' });
    const source = path.join(root, 'claim.pdf');
    await fs.writeFile(source, buildSyntheticPdf({ pages: ['Acme Corp FY2025 revenue was $42.5 million.'] }));
    const manager = await new DocumentManager(config).init();
    const server = createServer(manager);
    const client = new Client({ name: 'verify-test', version: '4.0.0' });
    t.after(async () => {
        await client.close();
        await server.close();
        await manager.close();
        await fs.rm(root, { recursive: true, force: true });
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);

    const search = await client.callTool({ name: 'pdf_search', arguments: { source, query: 'revenue' } });
    assert.equal(search.isError, undefined);
    const elementId = search.structuredContent.data.results[0].id;
    const ref = { documentId: search.structuredContent.documentId, extractionFingerprint: search.structuredContent.extractionFingerprint };

    const ok = await client.callTool({
        name: 'pdf_verify_claim',
        arguments: { ...ref, claim: 'Acme Corp FY2025 revenue was $42.5 million.', elementIds: [elementId], provider: 'deterministic' },
    });
    assert.equal(ok.isError, undefined);
    assert.equal(ok.structuredContent.data.verdict, 'supported');
    assert.equal(ok.structuredContent.data.attestation.algorithm, 'HMAC-SHA256');

    const bad = await client.callTool({
        name: 'pdf_verify_claim',
        arguments: { ...ref, claim: 'Acme Corp FY2023 revenue was $42.5 billion.', elementIds: [elementId], provider: 'deterministic' },
    });
    assert.equal(bad.structuredContent.data.verdict, 'contradicted');

    const stale = await client.callTool({
        name: 'pdf_verify_claim',
        arguments: { ...ref, claim: 'Anything', elementIds: ['block:999:999'], provider: 'deterministic' },
    });
    assert.equal(stale.isError, true);
    assert.equal(stale.structuredContent.data.error.code, 'stale_reference');
});

test('Stop Hook allows valid supported attestations and blocks contradicted or tampered ones', async () => {
    const secret = 'hook-test-secret';
    const validAtt = signAttestation({
        claim: 'Revenue was $42.5 million.',
        verdict: 'supported',
        confidence: 0.95,
        provider: 'deterministic',
        documentId: `doc_${'1'.repeat(64)}`,
        extractionFingerprint: '2'.repeat(64),
        elementIds: ['block:1:1'],
        sourceDigests: [`block:1:1:${'3'.repeat(64)}`],
    }, secret);

    const runHook = input => new Promise(resolve => {
        const child = execFile(process.execPath, [path.resolve('examples/hooks/verify-claims-hook.mjs')], {
            env: { ...process.env, PDF_DECOMPILER_ATTESTATION_KEY: secret, PDF_DECOMPILER_REQUIRE_ATTESTATION: '1' },
        }, (error, stdout) => resolve({ code: error ? error.code : 0, stdout }));
        child.stdin.end(JSON.stringify(input));
    });

    const allow = await runHook({ response: `Revenue was $42.5 million (page:1). <!-- pdf-decompiler-attestation: ${JSON.stringify(validAtt)} -->` });
    assert.equal(allow.code, 0);

    const blockMissing = await runHook({ response: 'Revenue was $42.5 million (page:1, block:p1).' });
    assert.equal(blockMissing.code, 2);
    assert.match(blockMissing.stdout, /"decision":"block"/);

    const blockTampered = await runHook({ response: `<!-- pdf-decompiler-attestation: ${JSON.stringify({ ...validAtt, confidence: 0.1 })} -->` });
    assert.equal(blockTampered.code, 2);
});
