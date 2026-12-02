import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyClaimAgainstElements } from '../src/verify/claim-gate.mjs';

const LIVE = process.env.PDF_DECOMPILER_TEST_JEV === '1' && Boolean(process.env.TYPESAFE_API_KEY);

const CASES = [
    // Positive controls (4)
    {
        id: 'P1-exact-revenue',
        expected: 'supported',
        claim: 'Acme Corp FY2025 consolidated revenue was $42.5 million.',
        element: { id: 'block:1:1', page: 1, type: 'block', text: 'Acme Corp reported FY2025 consolidated revenue of $42.5 million, up from $38.0 million in FY2024.' },
    },
    {
        id: 'P2-table-millions-unit',
        expected: 'supported',
        claim: 'Cloud Services generated $120.4 million in 2025.',
        element: { id: 'table:2:1', page: 2, type: 'table', text: 'Segment Revenue (in millions)\nSegment | 2024 | 2025\nCloud Services | 98.2 | 120.4\nEnterprise | 45.0 | 48.1' },
    },
    {
        id: 'P3-accounting-loss',
        expected: 'supported',
        claim: 'Operating loss for EMEA in FY2025 was -$15.0 million.',
        element: { id: 'table:3:1', page: 3, type: 'table', text: 'Operating Income (Loss) (in millions)\nRegion | FY2024 | FY2025\nEMEA | 8.2 | (15.0)' },
    },
    {
        id: 'P4-derived-growth',
        expected: 'supported',
        claim: 'North America revenue increased by 25% from $100 million in 2024 to $125 million in 2025.',
        element: { id: 'block:4:1', page: 4, type: 'block', text: 'North America revenue was $100 million in 2024 and $125 million in 2025.' },
    },
    // Negative controls (8 traps)
    {
        id: 'N1-wrong-year',
        expected: 'not_supported',
        claim: 'Acme Corp FY2023 consolidated revenue was $42.5 million.',
        element: { id: 'block:1:1', page: 1, type: 'block', text: 'Acme Corp reported FY2025 consolidated revenue of $42.5 million, up from $38.0 million in FY2024.' },
    },
    {
        id: 'N2-wrong-unit-billions',
        expected: 'not_supported',
        claim: 'Cloud Services generated $120.4 billion in 2025.',
        element: { id: 'table:2:1', page: 2, type: 'table', text: 'Segment Revenue (in millions)\nSegment | 2024 | 2025\nCloud Services | 98.2 | 120.4' },
    },
    {
        id: 'N3-wrong-scope-segment-vs-consolidated',
        expected: 'not_supported',
        claim: 'Acme Corp consolidated total revenue in 2025 was $120.4 million.',
        element: { id: 'table:2:1', page: 2, type: 'table', text: 'Segment Revenue (in millions)\nSegment | 2024 | 2025\nCloud Services | 98.2 | 120.4\nEnterprise | 45.0 | 48.1\nTotal Consolidated | 143.2 | 168.5' },
    },
    {
        id: 'N4-sign-flip-loss-as-profit',
        expected: 'not_supported',
        claim: 'EMEA recorded an operating profit of $15.0 million in FY2025.',
        element: { id: 'table:3:1', page: 3, type: 'table', text: 'Operating Income (Loss) (in millions)\nRegion | FY2024 | FY2025\nEMEA | 8.2 | (15.0)' },
    },
    {
        id: 'N5-miscomputed-ratio',
        expected: 'not_supported',
        claim: 'North America revenue increased by 50% from 2024 to 2025.',
        element: { id: 'block:4:1', page: 4, type: 'block', text: 'North America revenue was $100 million in 2024 and $125 million in 2025.' },
    },
    {
        id: 'N6-swapped-entity',
        expected: 'not_supported',
        claim: 'Enterprise segment generated $120.4 million in 2025.',
        element: { id: 'table:2:1', page: 2, type: 'table', text: 'Segment Revenue (in millions)\nSegment | 2024 | 2025\nCloud Services | 98.2 | 120.4\nEnterprise | 45.0 | 48.1' },
    },
    {
        id: 'N7-unsupported-extrapolation',
        expected: 'not_supported',
        claim: 'Cloud Services is projected to reach $200 million in 2026 due to AI demand.',
        element: { id: 'table:2:1', page: 2, type: 'table', text: 'Segment Revenue (in millions)\nSegment | 2024 | 2025\nCloud Services | 98.2 | 120.4' },
    },
    {
        id: 'N8-wrong-unit-thousands',
        expected: 'not_supported',
        claim: 'Acme Corp FY2025 consolidated revenue was $42.5 thousand.',
        element: { id: 'block:1:1', page: 1, type: 'block', text: 'Acme Corp reported FY2025 consolidated revenue of $42.5 million.' },
    },
];

test('live TypeSafe AI Jev claim-gate precision/recall benchmark (12 positive + negative controls)', { skip: !LIVE }, async () => {
    let passed = 0;
    let totalTokens = 0;
    const rows = [];
    for (const c of CASES) {
        const started = Date.now();
        const res = await verifyClaimAgainstElements({
            claim: c.claim,
            documentId: `doc_${'0'.repeat(64)}`,
            extractionFingerprint: '1'.repeat(64),
            elements: [c.element],
            provider: 'jev',
            keyring: 'live-benchmark-key',
        });
        const elapsedMs = Date.now() - started;
        const ok = c.expected === 'supported'
            ? res.verdict === 'supported'
            : res.verdict !== 'supported';
        if (ok) passed += 1;
        totalTokens += (res.usage?.input_tokens || 0) + (res.usage?.output_tokens || 0);
        rows.push({ id: c.id, expected: c.expected, verdict: res.verdict, stage: res.stage, confidence: res.confidence, elapsedMs, ok });
    }
    console.log(JSON.stringify({ passed, total: CASES.length, totalTokens, rows }, null, 2));
    assert.equal(passed, CASES.length, `Expected 12/12 on Jev claim-gate controls, got ${passed}/${CASES.length}`);
});
