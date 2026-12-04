import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const [input, pdfRoot, output] = process.argv.slice(2);
if (!output) throw new Error('Usage: node scripts/benchmark-sciegqa.mjs INPUT_JSON PDF_DIR OUTPUT_DIR');
const cases = JSON.parse(await readFile(input));
const root = path.resolve(pdfRoot);
await mkdir(output, { recursive: true });

for (const { id, doc, query, sha256 } of cases) {
    if (!/^\d+$/.test(id) || !/^\d{4}\.\d{5}$/.test(doc)) throw new Error(`Invalid case ${id}`);
    const source = path.join(root, `${doc}.pdf`);
    if (createHash('sha256').update(await readFile(source)).digest('hex') !== sha256) {
        throw new Error(`Source checksum mismatch: ${id}`);
    }
    const client = new Client({ name: 'sciegqa-localization', version: '1.0.0' });
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('../src/index.mjs', import.meta.url)), 'mcp', '--allow-root', root, '--cache-mode', 'none'],
        env: { PDF_DECOMPILER_OCR_POLICY: 'off', PDF_DECOMPILER_SEMANTIC_ENABLED: '0' },
        stderr: 'inherit',
    });
    const call = async (name, args) => {
        const result = await client.callTool({ name, arguments: args }, { timeout: 90_000 });
        if (result.isError) throw new Error(`${name}: ${JSON.stringify(result.structuredContent?.data?.error ?? result.content)}`);
        return result;
    };
    const record = { id, pages: [] };
    try {
        await client.connect(transport, { timeout: 15_000 });
        record.server = client.getServerVersion();
        let opened = (await call('pdf_open', { source, ocrPolicy: 'off' })).structuredContent;
        const ref = { documentId: opened.documentId, extractionFingerprint: opened.extractionFingerprint };
        const sourceId = opened.data.sourceId;
        const seen = new Set();
        while (!opened.completion.documentComplete) {
            const cursor = opened.nextCursor;
            if (!cursor || seen.has(cursor)) throw new Error('Document extraction did not complete');
            seen.add(cursor);
            opened = (await call('pdf_open', { ...ref, sourceId, cursor })).structuredContent;
        }
        const search = await call('pdf_search', {
            ...ref, query, strategy: 'full_text', granularity: 'page',
            budget: { pages: 5, estimatedTokens: 4_000, responseBytes: 24_000 },
        });
        if (search.structuredContent.data.textCoverage.unprocessedPages !== 0) throw new Error('Search coverage incomplete');
        record.pages = search.structuredContent.data.results.slice(0, 5).map(hit => hit.page);
        record.searchResultBytes = Buffer.byteLength(JSON.stringify(search));
        const hit = search.structuredContent.data.results[0];
        if (hit) {
            record.page = hit.page;
            record.citation = hit.citation;
            const bbox = hit.citation?.bbox;
            if (bbox) {
                try {
                    const render = await call('pdf_render_page', {
                        ...ref, page: hit.page, bbox, format: 'png', imageDelivery: 'inline', maxDimension: 1200,
                    });
                    const image = render.content.find(part => part.type === 'image');
                    if (!image) throw new Error('No inline PNG');
                    await writeFile(path.join(output, `${id}.png`), Buffer.from(image.data, 'base64'));
                    record.renderResultBytes = Buffer.byteLength(JSON.stringify(render));
                } catch (error) {
                    record.renderError = error.message;
                }
            }
        }
        await call('pdf_close', ref);
    } catch (error) {
        record.error = error.message;
    } finally {
        await client.close();
        await writeFile(path.join(output, `${id}.json`), `${JSON.stringify(record)}\n`);
        console.log(`${id} ${record.error ? 'error' : 'done'}`);
    }
}
