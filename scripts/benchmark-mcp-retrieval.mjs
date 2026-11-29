import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const [manifest, audit, pdfDirectory, peerPython, outputDirectory, python = 'python'] = process.argv.slice(2);
assert(outputDirectory, 'Usage: node scripts/benchmark-mcp-retrieval.mjs <cases.json> <audit.json> <pdf-dir> <peer-python> <output-dir> [baseline-python]');
const engines = ['decompiler', 'jztan', 'pypdf-bm25'];
const only = process.env.PDF_RETRIEVAL_ENGINE;
assert(!only || engines.includes(only), 'Unknown PDF_RETRIEVAL_ENGINE');
const citationDetail = process.env.PDF_RETRIEVAL_CITATION_DETAIL || 'full';
assert(['full', 'compact'].includes(citationDetail), 'Unknown PDF_RETRIEVAL_CITATION_DETAIL');
const root = await realpath(pdfDirectory);
const resultsDirectory = await mkdtemp(`${path.resolve(outputDirectory)}-`);
const peerConfig = path.join(resultsDirectory, 'peer.toml');
await writeFile(peerConfig, `[paths]\nallow = [${JSON.stringify(path.join(root, '*.pdf'))}]\n`);
const manifestBytes = await readFile(manifest);
const cases = JSON.parse(manifestBytes);
assert(Array.isArray(cases) && cases.length, 'The case manifest must contain at least one case');
const audits = new Map(JSON.parse(await readFile(audit)).map(entry => [entry.doc, entry]));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const k = 5;
const evidenceBytes = 8_000;
const raw = [];
const scores = [];

async function connect(transport) {
    const client = new Client({ name: 'pdf-retrieval-evaluation', version: '1.0.0' });
    await client.connect(transport, { timeout: 15_000 });
    return client;
}

async function call(client, name, args) {
    const result = await client.callTool({ name, arguments: args }, { timeout: 120_000 });
    assert(!result.isError, `${name} failed: ${JSON.stringify(result.structuredContent?.data?.error ?? result.content)}`);
    return result;
}

async function decompilerSearch(client, source, query, pageCount) {
    let opened = (await call(client, 'pdf_open', { source, ocrPolicy: 'off' })).structuredContent;
    const { documentId, extractionFingerprint } = opened;
    const reference = { documentId, extractionFingerprint };
    const { sourceId } = opened.data;
    try {
        const cursors = new Set();
        while (!opened.completion.documentComplete) {
            const cursor = opened.nextCursor;
            assert(cursor && !cursors.has(cursor) && cursors.size < pageCount, 'Extraction did not finish');
            cursors.add(cursor);
            opened = (await call(client, 'pdf_open', { ...reference, sourceId, cursor })).structuredContent;
        }
        assert.equal(opened.data.processedPages, pageCount);
        const search = { ...reference, query, strategy: 'full_text', granularity: 'page', citationDetail };
        const result = await call(client, 'pdf_search', { ...search, budget: { pages: k, estimatedTokens: 2_000, responseBytes: 12_000 } });
        const response = result.structuredContent;
        assert.equal(response.documentId, documentId);
        assert.equal(response.extractionFingerprint, extractionFingerprint);
        assert.equal(response.data.textCoverage.unprocessedPages, 0);
        assert.equal(response.data.citationDetail, citationDetail === 'compact' ? 'compact' : undefined);
        const hits = response.data.results.map(({ page, snippet, citation }) => {
            assert.equal(citation.pageId, `page:${page}`);
            assert.equal(citation.documentId, citationDetail === 'compact' ? undefined : documentId);
            assert.equal(citation.extractionFingerprint, citationDetail === 'compact' ? undefined : extractionFingerprint);
            return { page, snippet };
        });
        // Distinguish ranking misses from a first response that could not fit five hits.
        const ranking = hits.length === k ? result : await call(client, 'pdf_search', {
            ...search, budget: { pages: k, estimatedTokens: 32_000, responseBytes: 96_000 },
        });
        const topPages = ranking.structuredContent.data.results.map(hit => hit.page);
        assert.deepEqual(topPages.slice(0, hits.length), hits.map(hit => hit.page));
        return { hits, result, topPages };
    } finally {
        await call(client, 'pdf_close', reference);
    }
}

async function peerSearch(client, source, query, pageCount) {
    const result = await call(client, 'pdf_search', { path: source, query, mode: 'keyword', granularity: 'page', max_results: k });
    const body = result.structuredContent ?? JSON.parse(result.content[0].text);
    const data = body.result ?? body;
    assert.equal(data.searched_pages, pageCount);
    assert.equal(data.search_mode, 'keyword');
    return { hits: data.matches.map(({ page, excerpt }) => ({ page, snippet: excerpt ?? '' })), result };
}

function baselineSearch(source, query, pageCount) {
    const result = JSON.parse(execFileSync(python, [fileURLToPath(new URL('benchmark-native-bm25.py', import.meta.url)), source, query], { encoding: 'utf8' }));
    assert.equal(result.pageCount, pageCount);
    return { hits: result.hits, version: result.version };
}

for (const { id, doc, query, question = query, referenceIndex } of cases) {
    assert.match(doc, /^[A-Za-z0-9_-]+$/);
    const expected = audits.get(doc);
    assert(expected && expected.targetPage >= 1 && expected.targetPage <= expected.pageCount, `Invalid page audit for ${doc}`);
    const source = await realpath(path.join(root, `${doc}.pdf`));
    assert.equal(path.dirname(source), root);
    assert.equal(sha256(await readFile(source)), expected.sha256);
    assert.equal(referenceIndex + 1, expected.targetPage);

    for (const engine of only ? [only] : engines) {
        console.error(`${id} ${engine}`);
        try {
            let retrieved;
            if (engine === 'pypdf-bm25') {
                retrieved = baselineSearch(source, question, expected.pageCount);
            } else {
                const peer = engine === 'jztan';
                const transport = peer ? new StdioClientTransport({ command: peerPython, stderr: 'inherit',
                    // Point the peer at a run-local config so a personal config cannot change the comparison.
                    args: ['-I', '-c', 'import sys; from pathlib import Path; from pdf_mcp import config; config._DEFAULT_CONFIG_PATH = Path(sys.argv[1]); from pdf_mcp.server import main; main()', peerConfig],
                    env: { PDF_MCP_CACHE_DIR: path.join(resultsDirectory, 'peer-cache'),
                        PDF_MCP_UPDATE_CHECK: '0', PDF_MCP_OCR_AUTO_INSTALL: '0' },
                }) : new StdioClientTransport({ command: process.execPath, stderr: 'inherit',
                    args: [fileURLToPath(new URL('../src/index.mjs', import.meta.url))],
                    env: { PDF_DECOMPILER_ALLOW_ROOTS_JSON: JSON.stringify([root]), PDF_DECOMPILER_CACHE_MODE: 'none',
                        PDF_DECOMPILER_OCR_POLICY: 'off', PDF_DECOMPILER_SEMANTIC_ENABLED: '0' },
                });
                const client = await connect(transport);
                try {
                    retrieved = await (peer ? peerSearch : decompilerSearch)(client, source, question, expected.pageCount);
                    retrieved.server = client.getServerVersion();
                } finally {
                    await client.close();
                }
            }
            const { hits, result, topPages, ...versions } = retrieved;
            raw.push({ id, engine, hits, result, topPages, ...versions });
            const pages = [];
            let bytes = 0;
            for (const { page, snippet } of hits.slice(0, k)) {
                assert(Number.isInteger(page) && page >= 1 && page <= expected.pageCount && !pages.includes(page));
                const size = Buffer.byteLength(snippet);
                if (bytes + size > evidenceBytes) break;
                pages.push(page);
                bytes += size;
            }
            scores.push({ id, engine, pages, target: expected.targetPage, rank: pages.indexOf(expected.targetPage) + 1,
                evidenceBytes: bytes, estimatedEvidenceTokens: Math.ceil(bytes / 4),
                searchResultBytes: result ? Buffer.byteLength(JSON.stringify(result)) : undefined,
                topPages, topRank: topPages ? topPages.indexOf(expected.targetPage) + 1 : undefined, ...versions });
        } catch (error) {
            scores.push({ id, engine, error: error.message });
        }
    }
}

await writeFile(path.join(resultsDirectory, 'predictions.json'), JSON.stringify(raw, null, 2));
const report = { caseSha256: sha256(manifestBytes), node: process.version, platform: process.platform, evidenceBytes, citationDetail, scores };
await writeFile(path.join(resultsDirectory, 'scores.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ resultsDirectory, ...report }, null, 2));
if (scores.some(score => score.error)) process.exitCode = 1;
