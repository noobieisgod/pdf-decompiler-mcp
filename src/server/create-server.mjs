import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import pkg from '../../package.json' with { type: 'json' };
import { timingComplete, timingContext, timingMark, timingSnapshot } from '../runtime/timing.mjs';
import { PdfDecompilerError, publicError } from '../core/errors.mjs';
import { estimatedTokensForBytes, resolveBudget } from '../runtime/budget.mjs';
import { isPathInside } from '../security/source.mjs';
import {
    CloseSchema,
    DocumentInfoSchema,
    GetElementSchema,
    GetPagesSchema,
    OpenSchema,
    RenderPageSchema,
    SearchSchema,
    SearchDocumentsSchema,
    SearchFolderSchema,
    VerifyClaimSchema,
    OutputSchemas,
} from './schemas.mjs';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const REDUCIBLE_OPERATIONS = new Set(['pdf_search', 'pdf_search_documents', 'pdf_search_folder', 'pdf_get_pages', 'pdf_get_element']);
const BUDGETED_OPERATIONS = new Set([...REDUCIBLE_OPERATIONS, 'pdf_render_page']);
const PROTOCOL_WRAPPER_RESERVE_BYTES = 1024;
const PROTOCOL_WRAPPER_RESERVE_TOKENS = estimatedTokensForBytes(PROTOCOL_WRAPPER_RESERVE_BYTES);

function envelope(operation, args, data) {
    const {
        citations = data?.citation ? [data.citation] : [],
        warnings = [],
        diagnostics = null,
        omissions = [],
        budget = null,
        nextCursor = null,
        completion = { documentComplete: true, requestedScopeComplete: true, resultComplete: nextCursor === null },
        citation: _citation,
        _envelopeDocumentId,
        _envelopeExtractionFingerprint,
        ...payload
    } = data || {};
    return {
        schemaVersion: '4.0.0',
        operation,
        documentId: _envelopeDocumentId || data?.documentId || args?.documentId || null,
        extractionFingerprint: _envelopeExtractionFingerprint || data?.extractionFingerprint || args?.extractionFingerprint || null,
        data: payload,
        citations,
        warnings,
        diagnostics,
        omissions,
        budget,
        nextCursor,
        completion,
    };
}

function encodeCompactSummary(summary, maxBytes = 2048) {
    let encoded = JSON.stringify(summary);
    if (Buffer.byteLength(encoded) <= maxBytes) return encoded;
    const trimmed = { ...summary };
    if (Array.isArray(trimmed.pages) && trimmed.pages.length > 10) {
        trimmed.pages = [...trimmed.pages.slice(0, 5), '...', ...trimmed.pages.slice(-3)];
        encoded = JSON.stringify(trimmed);
        if (Buffer.byteLength(encoded) <= maxBytes) return encoded;
    }
    if (Array.isArray(trimmed.resourceUris) && trimmed.resourceUris.length > 3) {
        trimmed.resourceUris = trimmed.resourceUris.slice(0, 3);
        trimmed.resourceUriCount = summary.resourceUris.length;
        encoded = JSON.stringify(trimmed);
        if (Buffer.byteLength(encoded) <= maxBytes) return encoded;
    }
    delete trimmed.instruction;
    delete trimmed.pages;
    delete trimmed.resourceUris;
    encoded = JSON.stringify(trimmed);
    if (Buffer.byteLength(encoded) <= maxBytes) return encoded;
    delete trimmed.nextCursor;
    return JSON.stringify(trimmed);
}

function compactText(value) {
    const data = value.data || {};
    if (data.error) return JSON.stringify({ operation: value.operation, error: data.error, completion: value.completion });
    if (value.operation === 'pdf_verify_claim') {
        const findings = Array.isArray(data.findings)
            ? data.findings.slice(0, 5).map(f => ({ code: f.code, severity: f.severity, message: f.message }))
            : [];
        const attestation = data.attestation
            ? {
                algorithm: data.attestation.algorithm,
                keyId: data.attestation.keyId,
                signaturePrefix: typeof data.attestation.signature === 'string' ? data.attestation.signature.slice(0, 16) : undefined,
            }
            : null;
        return encodeCompactSummary({
            schemaVersion: value.schemaVersion,
            operation: value.operation,
            documentId: value.documentId,
            extractionFingerprint: value.extractionFingerprint,
            verdict: data.verdict,
            confidence: data.confidence,
            provider: data.provider,
            model: data.model,
            rationale: typeof data.rationale === 'string' ? data.rationale.slice(0, 500) : undefined,
            findingCount: data.findings?.length ?? 0,
            findings,
            verifiedElementIds: data.verifiedElementIds,
            attestation,
            completion: value.completion,
        });
    }
    if (data.outputFormat === 'markdown') {
        return encodeCompactSummary({
            schemaVersion: value.schemaVersion,
            operation: value.operation,
            documentId: value.documentId,
            extractionFingerprint: value.extractionFingerprint,
            outputFormat: 'markdown',
            pages: data.pages,
            markdownBytes: Buffer.byteLength(data.markdown),
            resourceUris: data.resourceUris,
            completion: value.completion,
            nextCursor: value.nextCursor,
            instruction: value.nextCursor ? 'Call pdf_get_pages again with the document reference and nextCursor; selectors may be omitted.' : 'Markdown retrieval is complete.',
        });
    }
    const summary = {
        schemaVersion: value.schemaVersion,
        operation: value.operation,
        documentId: value.documentId,
        extractionFingerprint: value.extractionFingerprint,
        pages: data.pages || undefined,
        elementCount: data.elements?.length,
        resultCount: data.results?.length,
        elementId: data.element?.id,
        resourceUri: data.uri,
        sourceId: data.sourceId,
        warningCount: value.warnings.length,
        omissionCount: value.omissions.length,
        nextCursor: value.nextCursor,
        completion: value.completion,
        instruction: value.nextCursor ? value.operation === 'pdf_get_pages'
            ? 'Call pdf_get_pages again with the document reference and nextCursor; selectors may be omitted.'
            : value.operation === 'pdf_open'
                ? 'Call pdf_open again with the returned document reference, sourceId, and nextCursor to continue extraction.'
                : `Call ${value.operation} again with nextCursor and unchanged arguments.` : undefined,
    };
    return encodeCompactSummary(summary);
}

function resultContent(value, asset = null, delivery = 'auto', responseBytes = 1_000_000) {
    const content = [{ type: 'text', text: compactText(value) }];
    if (!asset) return content;
    if (delivery === 'inline' && asset.data && Buffer.byteLength(asset.data, 'utf8') <= responseBytes) {
        content.push({ type: 'image', data: asset.data, mimeType: asset.mimeType });
    } else {
        content.push({
            type: 'resource_link',
            uri: asset.uri,
            name: asset.id,
            description: 'Immutable extraction-generation-bound PDF asset.',
            mimeType: asset.mimeType,
        });
    }
    return content;
}

function publicAsset(asset) {
    const { data, ...metadata } = asset;
    return metadata;
}

function stabilizeResult(result, { inlineImageTokens = null } = {}) {
    const budget = result.structuredContent.budget;
    const usage = budget?.usage;
    const imageBlock = Array.isArray(result.content) ? result.content.find(item => item.type === 'image' && typeof item.data === 'string') : null;
    const useInlineImageTokens = Boolean(imageBlock) && Number.isFinite(inlineImageTokens);
    const imageDataBytes = useInlineImageTokens ? Buffer.byteLength(imageBlock.data, 'utf8') : 0;
    if (useInlineImageTokens && budget) {
        budget.estimators = { ...(budget.estimators || {}), text: 'utf8_bytes_divided_by_4', image: 'generic_pixels_divided_by_750_advisory' };
    }
    if (usage) {
        usage.responseBytes = 0;
        usage.estimatedTokens = 0;
    }
    const baseBytes = Buffer.byteLength(JSON.stringify(result));
    for (let attempt = 0; attempt < 5; attempt += 1) {
        // Only these two decimal fields can change after the response is built.
        const bytes = usage ? baseBytes + String(usage.responseBytes).length + String(usage.estimatedTokens).length - 2 : baseBytes;
        const textBytes = useInlineImageTokens ? Math.max(0, bytes - imageDataBytes) : bytes;
        const measurement = {
            responseBytes: bytes + PROTOCOL_WRAPPER_RESERVE_BYTES,
            estimatedTokens: estimatedTokensForBytes(textBytes) + PROTOCOL_WRAPPER_RESERVE_TOKENS + (useInlineImageTokens ? inlineImageTokens : 0),
        };
        if (!usage || (usage.responseBytes === measurement.responseBytes && usage.estimatedTokens === measurement.estimatedTokens)) return { result, measurement };
        usage.responseBytes = measurement.responseBytes;
        usage.estimatedTokens = measurement.estimatedTokens;
    }
    throw new PdfDecompilerError('response_budget_exceeded', 'The complete MCP response budget accounting did not stabilize. Reduce the requested scope.');
}

function toolHandler(operation, managerCall, { assetResult = false, waitForRoots = null } = {}) {
    return async args => timingContext(operation, async () => {
        timingMark('request_receipt');
        try {
            if (waitForRoots) await waitForRoots();
            const requestedBudget = BUDGETED_OPERATIONS.has(operation) ? resolveBudget(args.budget) : null;
            const requestedBytes = requestedBudget?.responseBytes ?? 1_000_000;
            const requestedTokens = requestedBudget?.estimatedTokens ?? Infinity;
            const allowAutoFormatFallback = !args.format || args.format === 'auto';
            let wireResponseBytes = requestedBytes;
            let wireEstimatedTokens = requestedTokens;
            let delivery = args.imageDelivery;
            let formatOverride = null;
            for (let attempt = 0; attempt < 8; attempt += 1) {
                const callArgs = REDUCIBLE_OPERATIONS.has(operation)
                    ? { ...args, _wireResponseBytes: wireResponseBytes, _wireEstimatedTokens: wireEstimatedTokens }
                    : formatOverride ? { ...args, format: formatOverride } : args;
                const raw = await managerCall(callArgs);
                timingMark('manager_operation');
                const data = assetResult ? publicAsset(raw) : raw;
                const value = envelope(operation, args, data);
                if (timingSnapshot()) value.diagnostics = { ...(value.diagnostics || {}), ...timingSnapshot() };
                if (assetResult && delivery === 'inline' && Buffer.byteLength(raw.data || '', 'utf8') > requestedBytes) {
                    if (allowAutoFormatFallback && raw.mimeType !== 'image/jpeg' && formatOverride !== 'jpeg') {
                        formatOverride = 'jpeg';
                        continue;
                    }
                    delivery = 'resource';
                }
                if (assetResult && args.imageDelivery === 'inline' && delivery !== 'inline') {
                    value.warnings.push({ code: 'inline_image_omitted', message: 'The image exceeded the response budget and was returned as a resource link.' });
                }
                const content = resultContent(value, assetResult ? raw : null, delivery, requestedBytes);
                const { result, measurement } = stabilizeResult(
                    { content, structuredContent: value },
                    { inlineImageTokens: assetResult && delivery === 'inline' ? (raw.budget?.usage?.estimatedImageTokens ?? 0) : null },
                );
                if (measurement.responseBytes <= requestedBytes && measurement.estimatedTokens <= requestedTokens) {
                    timingMark('response_serialization');
                    timingComplete();
                    return result;
                }
                if (assetResult && delivery === 'inline') {
                    if (allowAutoFormatFallback && measurement.responseBytes > requestedBytes && raw.mimeType !== 'image/jpeg' && formatOverride !== 'jpeg') {
                        formatOverride = 'jpeg';
                        continue;
                    }
                    delivery = 'resource';
                    continue;
                }
                if (!REDUCIBLE_OPERATIONS.has(operation)) throw new PdfDecompilerError('response_budget_exceeded', 'The complete MCP response exceeded the hard response budget. Reduce the requested scope or continue with a cursor.');
                wireResponseBytes = Math.floor(wireResponseBytes * 0.7);
                wireEstimatedTokens = Math.floor(wireEstimatedTokens * 0.7);
            }
            throw new PdfDecompilerError('response_budget_exceeded', 'The complete MCP response exceeded the hard response budget after deterministic fragment reduction. Reduce the requested scope or continue with a cursor.');
        } catch (error) {
            const failure = publicError(error);
            const value = envelope(operation, args, {
                error: failure,
                completion: { documentComplete: false, requestedScopeComplete: false, resultComplete: true },
            });
            const result = { content: [{ type: 'text', text: compactText(value) }], structuredContent: value, isError: true };
            timingMark('response_serialization');
            timingComplete();
            return result;
        }
    });
}

function isFilesystemRoot(localPath) {
    const resolved = path.resolve(localPath);
    const parsed = path.parse(resolved);
    if (resolved === parsed.root) return true;
    if (process.platform === 'win32') {
        if (/^[A-Za-z]:[\\/]?$/.test(resolved)) return true;
        if (/^\\\\[^\\/]+[\\/][^\\/]+[\\/]?$/.test(resolved)) return true;
    }
    return resolved === path.dirname(resolved);
}

export function createServer(manager) {
    const server = new McpServer({
        name: 'pdf-decompiler-mcp',
        title: 'PDF Decompiler MCP',
        version: pkg.version,
    }, {
        instructions: 'Use low-context cited retrieval first: pass source directly to pdf_search, pdf_get_pages, or pdf_render_page for one-shot access (reusing session handles automatically), or call pdf_open for explicit lifecycle control and pdf_search_folder to search a local PDF folder. pdf_search defaults to compact citations; use granularity "page" for broad navigation. Read target pages with pdf_get_pages using mode "text", outputFormat "markdown", and citationDetail "compact", or structured mode with detail "compact". Read full tables with pdf_get_element. Use pdf_verify_claim to verify high-stakes quantitative or factual claims against cited canonical elements and obtain signed HMAC-SHA256 attestations. Close every explicitly opened sourceId when finished.',
    });

    const operatorAllowRoots = [...(manager.config?.allowRoots || [])];
    let rootsReadyPromise = null;
    let rootsSyncSeq = 0;

    // MCP roots/list workspace auto-authorization (never widening operator --allow-root)
    const syncClientRoots = async () => {
        const seq = ++rootsSyncSeq;
        try {
            if (typeof server.server?.listRoots !== 'function') return;
            const caps = server.server.getClientCapabilities?.();
            if (!caps?.roots) return;
            const { roots } = await server.server.listRoots();
            if (seq !== rootsSyncSeq) return;
            const localRoots = [];
            for (const root of roots || []) {
                if (typeof root?.uri === 'string' && root.uri.startsWith('file://')) {
                    try {
                        const localPath = fileURLToPath(root.uri);
                        if (!isFilesystemRoot(localPath)) localRoots.push(localPath);
                    } catch { /* ignore malformed URI */ }
                }
            }
            if (operatorAllowRoots.length > 0) {
                const canonicalOpRoots = await Promise.all(
                    operatorAllowRoots.map(r => fs.realpath(path.resolve(r)).catch(() => path.resolve(r))),
                );
                const accepted = [];
                for (const candidate of localRoots) {
                    const resolvedCandidate = await fs.realpath(path.resolve(candidate)).catch(() => path.resolve(candidate));
                    if (!isFilesystemRoot(resolvedCandidate)
                        && canonicalOpRoots.some(opRoot => isPathInside(opRoot, resolvedCandidate))) {
                        accepted.push(resolvedCandidate);
                    }
                }
                if (accepted.length && typeof manager.registerWorkspaceRoots === 'function') {
                    manager.registerWorkspaceRoots(accepted);
                }
            } else {
                if (Array.isArray(manager.config?.allowRoots)) {
                    manager.config.allowRoots = [];
                }
                if (localRoots.length && typeof manager.registerWorkspaceRoots === 'function') {
                    manager.registerWorkspaceRoots(localRoots);
                }
            }
        } catch {
            // Clients that do not implement roots/list simply fall back to explicit allowRoots.
        }
    };
    const waitForRoots = async () => {
        if (!rootsReadyPromise) return;
        let timer;
        try {
            await Promise.race([
                rootsReadyPromise,
                new Promise(resolve => {
                    timer = setTimeout(resolve, 500);
                    timer.unref?.();
                }),
            ]);
        } finally {
            if (timer) clearTimeout(timer);
        }
    };
    if (server.server) {
        const previousInitialized = server.server.oninitialized;
        server.server.oninitialized = (...initArgs) => {
            previousInitialized?.(...initArgs);
            rootsReadyPromise = syncClientRoots();
        };
        if (typeof server.server.setNotificationHandler === 'function') {
            server.server.setNotificationHandler('notifications/roots/list_changed', () => {
                rootsReadyPromise = syncClientRoots();
            });
        }
    }

    const registerToolHandler = (operation, managerCall, options = {}) =>
        toolHandler(operation, managerCall, { ...options, waitForRoots });

    server.registerTool('pdf_open', {
        title: 'Open and decompose PDF',
        description: 'Open an allowed local or HTTPS PDF and return its exact extraction generation. To add selected pages, pass pages with the active documentId, extractionFingerprint, and sourceId without source. Use the returned cursor to continue through all missing pages.',
        inputSchema: OpenSchema,
        outputSchema: OutputSchemas.pdf_open,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_open', args => manager.open(args)));

    server.registerTool('pdf_document_info', {
        title: 'Get PDF document information',
        description: 'Return metadata, outline, decomposition counts, cache status, warnings, and generation-bound resource lifetime. Accepts either documentId+extractionFingerprint or a one-shot source path.',
        inputSchema: DocumentInfoSchema,
        outputSchema: OutputSchemas.pdf_document_info,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_document_info', args => manager.documentInfo(args)));

    server.registerTool('pdf_search', {
        title: 'Search decomposed PDF',
        description: 'Search extracted elements with offline BM25, exact phrases, optional semantic search, or hybrid search. Accepts either documentId+extractionFingerprint or a one-shot source path. Defaults to citationDetail "compact".',
        inputSchema: SearchSchema,
        outputSchema: OutputSchemas.pdf_search,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_search', args => manager.search(args)));

    server.registerTool('pdf_search_documents', {
        title: 'Search across open PDFs',
        description: 'Rank cited keyword or phrase matches across two to eight open PDF generations in a single call. Supports citationDetail "compact" (default) and granularity "page".',
        inputSchema: SearchDocumentsSchema,
        outputSchema: OutputSchemas.pdf_search_documents,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_search_documents', args => manager.searchDocuments(args)));

    server.registerTool('pdf_search_folder', {
        title: 'Search local folder of PDFs',
        description: 'Bounded multi-PDF search across up to 32 PDF files in an allowed local directory. Ranks cited matches across files in one call.',
        inputSchema: SearchFolderSchema,
        outputSchema: OutputSchemas.pdf_search_folder,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_search_folder', args => manager.searchFolder(args)));

    server.registerTool('pdf_get_pages', {
        title: 'Get PDF page elements',
        description: 'Return deterministic cited elements for selected pages under explicit response budgets and signed cursors. Accepts either documentId+extractionFingerprint or a one-shot source path. Start textual questions with mode text, outputFormat "markdown", and citationDetail "compact" (or structured detail "compact") for low-context reading.',
        inputSchema: GetPagesSchema,
        outputSchema: OutputSchemas.pdf_get_pages,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_get_pages', args => manager.getPages(args)));

    server.registerTool('pdf_get_element', {
        title: 'Get PDF element',
        description: 'Resolve one element within the supplied extraction generation. Accepts either documentId+extractionFingerprint or a one-shot source path. For tables, pass tableDetail "compact" when per-cell bounding boxes are not needed.',
        inputSchema: GetElementSchema,
        outputSchema: OutputSchemas.pdf_get_element,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_get_element', args => manager.getElement(args)));

    server.registerTool('pdf_render_page', {
        title: 'Render PDF page',
        description: 'Render a bounded page or crop only when text retrieval identifies a need for visual evidence (scanned pages, low-confidence OCR, or complex visual tables). Accepts either documentId+extractionFingerprint or a one-shot source path. Pass imageDelivery "inline" for inline image blocks.',
        inputSchema: RenderPageSchema,
        outputSchema: OutputSchemas.pdf_render_page,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_render_page', args => manager.renderPage(args), { assetResult: true }));

    server.registerTool('pdf_verify_claim', {
        title: 'Verify claim against cited PDF elements',
        description: 'Verify a factual or quantitative claim against authoritative canonical PDF elements using Stage 1 deterministic numeric/unit/year/derived-math checks plus optional Stage 2 semantic decision models (e.g. TypeSafe AI Jev), returning a signed HMAC-SHA256 attestation.',
        inputSchema: VerifyClaimSchema,
        outputSchema: OutputSchemas.pdf_verify_claim,
        annotations: READ_ONLY,
    }, registerToolHandler('pdf_verify_claim', args => manager.verifyClaim(args)));

    server.registerTool('pdf_close', {
        title: 'Close PDF document',
        description: 'Release the caller reference by documentId+extractionFingerprint or by sourceId alone. Process-local data is deleted when the final reference closes; persistent cache deletion is explicit.',
        inputSchema: CloseSchema,
        outputSchema: OutputSchemas.pdf_close,
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    }, registerToolHandler('pdf_close', args => manager.closeDocument(args)));

    server.registerResource('pdf-decompiler-generation-resource',
        new ResourceTemplate('pdf-decompiler://document/{documentId}/{extractionFingerprint}/{kind}/{id}', { list: undefined }),
        {
            title: 'PDF Decompiler immutable resource',
            description: 'Read-only canonical data or an asset bound to one exact extraction generation.',
            mimeType: 'application/octet-stream',
        },
        async uri => ({ contents: [{ uri: uri.toString(), ...(await manager.readResource(uri.toString())) }] }));

    server.registerResource('pdf-decompiler-markdown-resource',
        new ResourceTemplate('pdf-decompiler://document/{documentId}/{extractionFingerprint}/markdown/{markdownFormatVersion}/{serializerFingerprint}/full.md', { list: undefined }),
        {
            title: 'PDF Decompiler complete Markdown export',
            description: 'Read-only complete Markdown bound to one extraction generation and serializer fingerprint.',
            mimeType: 'text/markdown',
        },
        async uri => ({ contents: [{ uri: uri.toString(), ...(await manager.readResource(uri.toString())) }] }));

    return server;
}
