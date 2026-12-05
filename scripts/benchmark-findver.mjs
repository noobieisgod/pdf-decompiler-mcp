import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runDeterministicVerification } from '../src/verify/deterministic.mjs';

const [inputs, labels, reportRoot, output] = process.argv.slice(2);
assert(output, 'Usage: node scripts/benchmark-findver.mjs inputs.json labels.json reports output.json');
const load = async file => JSON.parse(await readFile(file, 'utf8'));
const cases = await load(inputs);
const gold = new Map((await load(labels)).map(row => [row.id, row.entailed]));
assert.equal(cases.length, gold.size);

function numerals(text) {
    return text.normalize('NFKC').replaceAll('−', '-').match(/[+-]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?/g)?.map(raw => {
        const [integral, fraction = ''] = raw.replaceAll(',', '').split('.');
        const cleanFraction = fraction.replace(/0+$/, '');
        const value = BigInt(integral);
        const preservedSign = value === 0n && cleanFraction && integral.startsWith('-') ? '-' : '';
        return `${preservedSign}${value}${cleanFraction ? `.${cleanFraction}` : ''}`;
    }) ?? [];
}

const rows = [];
for (const item of cases) {
    assert(gold.has(item.id));
    const row = { id: item.id, report: item.report, expected: gold.get(item.id) };
    try {
        const file = item.report.endsWith('.json') ? item.report : `${item.report}.json`;
        assert(/^[\w.-]+\.json$/.test(file));
        const report = await load(join(reportRoot, file));
        const chunks = new Map(report.context.map(entry => [entry.id, entry.context]));
        assert.equal(chunks.size, report.context.length);
        const texts = item.contextIds.map(id => {
            const text = chunks.get(id);
            assert(typeof text === 'string' && text.trim(), 'Missing or empty annotated block');
            return text;
        });
        const result = runDeterministicVerification(item.claim, texts.map(text => ({ text })));
        row.verifier = result.status === 'pass' ? 'accept' : result.status === 'contradicted' ? 'oppose' : 'abstain';
        row.diagnostics = result.findings;
        const claimNumbers = numerals(item.claim);
        const evidenceNumbers = new Set(texts.flatMap(numerals));
        row.numbersOnly = claimNumbers.length && claimNumbers.every(value => evidenceNumbers.has(value)) ? 'accept' : 'abstain';
    } catch (error) {
        row.error = error.message;
        row.verifier = row.numbersOnly = 'error';
    }
    rows.push(row);
}
const table = {};
for (const arm of ['verifier', 'numbersOnly']) {
    table[arm] = {};
    for (const expected of [true, false]) {
        const subset = rows.filter(row => row.expected === expected);
        table[arm][expected] = Object.fromEntries(['accept', 'oppose', 'abstain', 'error'].map(action => [action, subset.filter(row => row[arm] === action).length]));
    }
}
await writeFile(output, `${JSON.stringify({ table, rows }, null, 2)}\n`);
console.log(JSON.stringify(table, null, 2));
