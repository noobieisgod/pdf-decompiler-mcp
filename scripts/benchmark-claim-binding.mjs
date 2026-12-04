import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const localFile = name => fileURLToPath(new URL(name, import.meta.url));
const source = localFile('../evaluation/samples/sample-annual-report.pdf');
const protocol = process.argv[2] ?? localFile('../docs/CLAIM-BINDING-EVALUATION.md');
const plan = await readFile(protocol, 'utf8');
const cases = [...plan.matchAll(/^\| (N\d+) \| (C\+S|C|S) \| (.*?) \| ([SCU]) \| ([SCU]) \|/gm)];
assert.equal(cases.length, 20);
const hash = createHash('sha256').update(await readFile(source)).digest('hex');
assert.equal(hash, 'caf200822971b688099abf0b613b009a45d7fd5e141e86b702924b469c3a5140');

const client = new Client({ name: 'numeric-claim-binding', version: '1.0.0' });
const transport = new StdioClientTransport({
    command: process.execPath,
    args: [localFile('../src/index.mjs'), 'mcp', '--allow-root', path.dirname(source), '--cache-mode', 'none'],
    env: { PDF_DECOMPILER_OCR_POLICY: 'off', PDF_DECOMPILER_SEMANTIC_ENABLED: '0' },
    stderr: 'inherit',
});
async function call(name, args) {
    const result = await client.callTool({ name, arguments: args }, { timeout: 90_000 });
    assert(!result.isError, `${name}: ${JSON.stringify(result.structuredContent?.data?.error ?? result.content)}`);
    return result.structuredContent;
}

try {
    await client.connect(transport, { timeout: 15_000 });
    const opened = await call('pdf_open', { source, ocrPolicy: 'off' });
    assert(opened.completion.documentComplete);
    const ref = { documentId: opened.documentId, extractionFingerprint: opened.extractionFingerprint };
    const evidence = { C: ['table:14:1'], S: ['table:6:1'] };
    for (const [label, ids] of Object.entries(evidence)) {
        const result = await call('pdf_get_element', { ...ref, elementId: ids[0], tableDetail: 'compact' });
        const element = result.data.element;
        assert.equal(element.type, 'table');
        assert.match(element.text, label === 'C' ? /CONSOLIDATED STATEMENTS OF OPERATIONS/ : /Segment net income/);
    }
    const labels = { S: 'supported', C: 'contradicted', U: 'unsubstantiated' };
    const results = [];
    for (const [, id, scope, claim, expected, numbersOnly] of cases) {
        const elementIds = scope.split('+').flatMap(key => evidence[key]);
        const { data } = await call('pdf_verify_claim', { ...ref, claim, elementIds, provider: 'deterministic' });
        results.push({ id, expected: labels[expected], numbersOnly: labels[numbersOnly], verdict: data.verdict,
            findings: data.findings, rationale: data.rationale, elementIds });
    }
    console.log(JSON.stringify({ server: client.getServerVersion(), sha256: hash, ref, results }, null, 2));
    await call('pdf_close', ref);
} finally {
    await client.close();
}
