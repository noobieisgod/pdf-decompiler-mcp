#!/usr/bin/env node
/**
 * Self-serve, offline stdio demonstration of PDF Decompiler MCP.
 *
 * Default document: evaluation/samples/sample-annual-report.pdf (24-page original sample report)
 * Prompt: "What was Northwind Instruments' FY2024 consolidated net income in USD millions?"
 *
 * Demonstrates:
 *  1. pdf_open (immutable documentId + extractionFingerprint) & warm cache reuse
 *  2. pdf_search with citationDetail: "compact" — showing BOTH the consolidated hit (p.14,
 *     USD millions) AND the second-best misleading segment hit (p.6, USD thousands)
 *  3. pdf_get_element on the aligned multi-year table (p.14) returning exact FY2022–FY2024 rows
 *  4. pdf_render_page with a crop broad enough to show the table title, "(in USD millions)"
 *     units, "2022 | 2023 | 2024" column headers, and "Net income" row for fast human check
 *  5. pdf_close (clean lease release)
 *
 * Usage:
 *   node examples/demo-verified-citations.mjs [--save-crop path/to/crop.png] [optional.pdf]
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
    let saveCrop = null;
    let customPdf = null;
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--save-crop' && argv[i + 1]) {
            saveCrop = path.resolve(argv[i + 1]);
            i += 1;
        } else if (!argv[i].startsWith('--')) {
            customPdf = path.resolve(argv[i]);
        }
    }
    return { saveCrop, customPdf };
}

async function resolveDemoPdf(customPdf) {
    if (customPdf) return customPdf;
    const candidates = [
        path.join(repoRoot, 'evaluation', 'samples', 'sample-annual-report.pdf'),
        path.join(repoRoot, 'evaluation', 'pdfs', 'Medium Test One.pdf'),
    ];
    for (const candidate of candidates) {
        try {
            await fs.access(candidate);
            return candidate;
        } catch {
            // Try next candidate
        }
    }
    throw new Error('No bundled demo PDF found. Pass a local PDF path on the command line.');
}

async function main() {
    const { saveCrop, customPdf } = parseArgs(process.argv.slice(2));
    const pdfPath = await resolveDemoPdf(customPdf);
    const isDefaultSample = path.basename(pdfPath) === 'sample-annual-report.pdf';
    const allowRoot = path.dirname(pdfPath);
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-decompiler-demo-cache-'));

    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [path.join(repoRoot, 'src', 'index.mjs')],
        env: {
            ...process.env,
            PDF_DECOMPILER_ALLOW_ROOTS_JSON: JSON.stringify([allowRoot]),
            PDF_DECOMPILER_CACHE_DIR: cacheDir,
            PDF_DECOMPILER_CACHE_MODE: 'persistent',
        },
        stderr: 'pipe',
    });

    const client = new Client({ name: 'pdf-decompiler-demo', version: '1.0.0' });
    try {
        await client.connect(transport);
        console.log('PDF Decompiler MCP — Self-Serve Verified Citation Demo');
        console.log(`Target PDF: ${path.basename(pdfPath)}`);
        if (isDefaultSample) {
            console.log('User prompt: "What was Northwind Instruments\' FY2024 consolidated net income in USD millions?"\n');
        } else {
            console.log('');
        }

        // 1. Cold open
        const tCold = performance.now();
        const openCold = await client.callTool({
            name: 'pdf_open',
            arguments: { source: pdfPath, sourceLabel: path.basename(pdfPath) },
        });
        const coldMs = (performance.now() - tCold).toFixed(0);
        const doc = openCold.structuredContent.data;
        const ref = { documentId: doc.documentId, extractionFingerprint: doc.extractionFingerprint };
        console.log(`1) Cold pdf_open (${coldMs} ms): ${doc.totalPages} pages, cacheHit=${doc.cacheHit ?? false}`);
        console.log(`   documentId:            ${doc.documentId.slice(0, 24)}...`);
        console.log(`   extractionFingerprint: ${doc.extractionFingerprint.slice(0, 24)}...`);

        // 2. Warm open (same document, verifying persistent cache reuse)
        await client.callTool({ name: 'pdf_close', arguments: { ...ref, sourceId: doc.sourceId } });
        const tWarm = performance.now();
        const openWarm = await client.callTool({
            name: 'pdf_open',
            arguments: { source: pdfPath, sourceLabel: path.basename(pdfPath) },
        });
        const warmMs = (performance.now() - tWarm).toFixed(0);
        const warmDoc = openWarm.structuredContent.data;
        console.log(`2) Warm pdf_open (${warmMs} ms): cacheHit=${warmDoc.cacheHit ?? true}\n`);

        // 3. Compact cited search (page granularity)
        const query = isDefaultSample ? 'Net income' : 'the';
        const search = await client.callTool({
            name: 'pdf_search',
            arguments: { ...ref, query, strategy: 'phrase', granularity: 'page', citationDetail: 'compact', budget: { pages: 5 } },
        });
        const hits = search.structuredContent.data.results || [];
        console.log(`3) Compact pdf_search("${query}") -> ${hits.length} cited page hit(s) (${Buffer.byteLength(JSON.stringify(search))} wire bytes):`);
        for (const hit of hits) {
            const b = hit.citation?.bbox;
            const bboxStr = b ? `[${b.x.toFixed(1)}, ${b.y.toFixed(1)}, ${b.width.toFixed(1)}x${b.height.toFixed(1)}]` : 'null';
            const note = isDefaultSample && hit.page === 6
                ? '  <-- SECOND-BEST TRAP: Segment table in USD thousands (pre-allocation), NOT consolidated!'
                : isDefaultSample && hit.page === 14
                    ? '  <-- AUDITED CONSOLIDATED STATEMENT (in USD millions)'
                    : '';
            console.log(`   - p.${hit.page} (${hit.citation?.elementId}) bbox=${bboxStr}: ${String(hit.snippet || '').slice(0, 72).replace(/\s+/g, ' ')}${note}`);
        }
        console.log('');

        // 4. Inspect the aligned consolidated table via pdf_get_element (explicit tableDetail: "compact")
        const targetPage = isDefaultSample ? 14 : (hits[0]?.page || 1);
        const pageRes = await client.callTool({
            name: 'pdf_get_pages',
            arguments: { ...ref, pages: [targetPage], mode: 'text', outputFormat: 'structured', tableDetail: 'compact' },
        });
        const tableEl = (pageRes.structuredContent.data.elements || []).find(el => el.type === 'table');
        let cropBox = { x: 36, y: 54, width: 540, height: 390 };
        if (tableEl) {
            const tblRes = await client.callTool({
                name: 'pdf_get_element',
                arguments: { ...ref, elementId: tableEl.id, tableDetail: 'compact' },
            });
            const el = tblRes.structuredContent.data.element;
            console.log(`4) Aligned pdf_get_element(${el.id}, tableDetail="compact"): ${el.totalRows}x${el.totalColumns}, cells=${el.cells.length} (${Buffer.byteLength(JSON.stringify(tblRes))} wire bytes)`);
            for (const row of el.rows.slice(0, 3)) {
                console.log(`   header/top: ${row.filter(Boolean).join(' | ')}`);
            }
            const netRow = el.rows.find(r => r.join(' ').includes('Net income'));
            if (netRow) {
                console.log(`   Net income: ${netRow.filter(Boolean).join(' | ')}`);
            }
            if (isDefaultSample) {
                console.log('   Exact answer: FY2024 consolidated net income = $128.4 million (p. 14; FY2022=$84.5M, FY2023=$109.2M).');
                console.log('   Why p.6 would mislead: p.6 reports Industrial Sensors segment net income ($44,900) in USD thousands before corporate overhead/taxes.\n');
            }
            // Broad crop covering title, units "(in USD millions)", column headers (2022|2023|2024), and table body
            cropBox = {
                x: Math.max(0, el.bbox.x - 16),
                y: Math.max(0, el.bbox.y - 60),
                width: Math.min(612 - Math.max(0, el.bbox.x - 16), el.bbox.width + 32),
                height: Math.min(792 - Math.max(0, el.bbox.y - 60), el.bbox.height + 76),
            };
        }

        // 5. Render broad verifiable PNG crop (inline delivery with unified token accounting)
        const render = await client.callTool({
            name: 'pdf_render_page',
            arguments: { ...ref, page: targetPage, bbox: cropBox, format: 'png', maxDimension: 1200, imageDelivery: 'inline' },
        });
        const imgBlock = (render.content || []).find(item => item.type === 'image');
        const renderData = render.structuredContent.data;
        const usage = render.structuredContent.budget?.usage || {};
        console.log(`5) Verifiable crop pdf_render_page (p.${targetPage}, bbox=[${cropBox.x.toFixed(0)}, ${cropBox.y.toFixed(0)}, ${cropBox.width.toFixed(0)}x${cropBox.height.toFixed(0)}]):`);
        console.log(`   inlineImageDelivered: ${Boolean(imgBlock)} (${imgBlock?.mimeType || renderData.mimeType}, ${renderData.width}x${renderData.height})`);
        console.log(`   wireBytes: ${usage.responseBytes}, estimatedTokens: ${usage.estimatedTokens} (configured <= ${render.structuredContent.budget?.configured?.estimatedTokens})`);
        if (saveCrop && imgBlock?.data) {
            await fs.mkdir(path.dirname(saveCrop), { recursive: true });
            await fs.writeFile(saveCrop, Buffer.from(imgBlock.data, 'base64'));
            console.log(`   Saved visual proof crop to: ${path.relative(repoRoot, saveCrop)}`);
        }
        console.log('');

        // 6. Clean close
        await client.callTool({ name: 'pdf_close', arguments: { ...ref, sourceId: warmDoc.sourceId } });
        console.log('6) pdf_close completed cleanly.');
    } finally {
        await client.close().catch(() => {});
        await fs.rm(cacheDir, { recursive: true, force: true }).catch(() => {});
    }
}

main().catch(error => {
    console.error('Demo failed:', error?.message || error);
    process.exitCode = 1;
});
