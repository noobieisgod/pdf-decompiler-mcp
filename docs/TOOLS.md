# Tool Reference

Generated input and envelope schemas are in [`schemas/`](../schemas/).

Every tool returns `structuredContent` and a bounded compact text content block. The common envelope contains `schemaVersion` (`"4.0.0"`), `operation`, `documentId`, `extractionFingerprint`, `data`, `citations`, `warnings`, `diagnostics`, `omissions`, `budget`, `completion`, and `nextCursor`. Common fields never repeat inside `data`.

Most retrieval and inspection tools (`pdf_document_info`, `pdf_search`, `pdf_get_pages`, `pdf_get_element`, `pdf_render_page`, and `pdf_verify_claim`) accept either an explicit `{ documentId, extractionFingerprint }` pair or a one-shot `source` path/URL. When `source` is provided without `documentId`, the server opens and reuses a session handle automatically.

Completion fields are independent:

- `documentComplete` means every PDF page has been processed into the canonical generation.
- `requestedScopeComplete` means every page or region requested by this operation has been processed into the canonical generation.
- `resultComplete` means the current retrieval cursor chain has no remaining output fragments.

## `pdf_open`

Accepts a local path or HTTPS source, optional `sourceLabel`, page intervals, OCR policy, refresh flag, image dimension, or partial-decomposition cursor. Every successful new source open returns a distinct random process-local `sourceId` and safe descriptor, even when identical bytes share the same document ID and canonical generation.

To add selected pages without reading or downloading the PDF again, pass `pages`, `documentId`, `extractionFingerprint`, and an active `sourceId`. Omit `source`. The call keeps the same handle, source label, and OCR policy, so one close releases the handle after any number of selections. When an unscoped automatic open defers OCR on a large document with many scanned or unmapped-font pages (`ocr_deferred_large_document`), passing targeted `pages` with the active handle runs bounded on-demand OCR for those pages and replaces them atomically in the generation. To fill all remaining pages, use the decomposition cursor with its original handle. Restart any retrieval cursor issued against a partial generation after adding pages. An extraction cursor does not make the open response retrieval-incomplete, so `resultComplete` remains true.

## `pdf_document_info`

Accepts `{ documentId, extractionFingerprint }` or one-shot `source`. Returns metadata, outline, page classifications, visual signals, element counts, decomposition state, cache location and policy, active leases, all active safe source descriptors for the generation, resource lifetime, and complete Markdown export status.

## `pdf_search`

Accepts `{ documentId, extractionFingerprint }` or one-shot `source`, plus a required `query`. Strategies are `full_text`, `semantic`, `hybrid`, and `phrase`. Use `phrase` for up to 64 consecutive normalized tokens within a single indexed element. Han and Kana characters count separately so that phrases can match inside unspaced Chinese and Japanese text. Case, punctuation, and spacing are ignored. Filters include `pages` and `elementTypes`. Semantic failure emits a warning and returns BM25 results. Cursors bind the index version and a digest of the normalized query and arguments without exposing query text.

`textCoverage` counts unprocessed and uncertain pages in the search scope. Uncertain pages include extraction failures, visual-fallback / deferred-OCR pages, unrecovered unmapped-font pages, rejected OCR regions, and visual pages with no extracted text. Whenever either count is nonzero, `pdf_search` emits `search_text_coverage_incomplete` (even if hits were found on other readable pages) and lists affected page ranges so callers do not treat missing results as absence. Zero counts mean these checks found no known gaps.

When a `pdf_search` hit resolves to a table, optional `tableContext` attaches verbatim document-supported `title`, `units`, canonical `headers`, `matchedRows`, `contextElementIds`, and `sourceBbox` (the union of the table and attached context blocks for one-call `pdf_render_page` verification).

Set `granularity: "page"` with `full_text` or `phrase` for one cited excerpt per page. Page ranking uses exact phrase occurrences, then query terms covered, then the strongest matching element. Use `budget.pages` to limit the number of pages per response. The default ranks individual matching elements.

For keyword search, try short phrases likely to appear in the PDF, such as a heading, metric, or named entity. If the first response has a cursor, repeat the request with that cursor to read more ranked hits.

`citationDetail` defaults to `"compact"` in v4.0 (`schemaVersion: "4.0.0"`), sharing document identifiers across hits. `data.citationDetail` reports `"compact"`, and the envelope's `citations` array is empty. Each hit's `citation` contains `pageId`, `elementId`, and `bbox`. A grouped hit may also have `citations` containing its additional references. To reconstruct any full citation, add the envelope's `documentId` and `extractionFingerprint`. Pass `citationDetail: "full"` to populate full citation objects in the envelope `citations` array. Repeat `citationDetail` with the query and options when continuing search.

## `pdf_search_documents`

Pass `documents` with two to eight open document references and a `query` of up to 512 characters. Each reference must include its `documentId` and `extractionFingerprint`. At least two distinct generations must have active source handles. Search uses shared BM25 statistics across the selected documents. The optional `strategy` accepts `full_text` or `phrase`. Supports `granularity` (`"element"` or `"page"`) and `citationDetail` (`"compact"` by default, or `"full"`).

Each hit includes an exact citation. The response reports text coverage for each document, and the pages budget counts the same page number in different PDFs separately. Repeat the query and options with `nextCursor` to continue. Extend or close any selected document and start a new search.

Keyword and phrase search use the matching cell's box when exactly one cell in a hit contains the query. The citation keeps the table's element ID so it can be opened with `pdf_get_element`. Matches across cells or in several cells cite the whole table.

## `pdf_search_folder`

Performs bounded multi-PDF search across up to 32 PDF files (`maxFiles` 1–32, optional `recursive` traversal) inside an allowed local `folder` (enforcing `--allow-root` and `--deny-root` policy). Accepts `query` (up to 512 characters), `strategy` (`"full_text"` or `"phrase"`), `granularity` (`"element"` or `"page"`), `citationDetail` (`"compact"` by default, or `"full"`), `elementTypes`, and `budget`.

Returns ranked cited hits across matching documents alongside `searchedFiles`, `skippedFiles` (with reasons), and per-document `documentId`, `extractionFingerprint`, `sourceLabel`, and `textCoverage`.

## `pdf_get_pages`

Accepts `{ documentId, extractionFingerprint }` or one-shot `source`, page numbers or ranges, `text`, `balanced`, or `fidelity` mode, element inclusion and exclusion overrides, budgets, and a cursor. `outputFormat` is `"structured"` by default or `"markdown"`. `tableDetail` is `"compact"` by default or `"full"`. For structured output, `detail` defaults to `"compact"` (stripping null/default fields to save ~50% tokens); pass `detail: "full"` for complete canonical element fields.

Markdown data contains `outputFormat`, `markdownFormatVersion`, `pages`, `markdown`, and resource URIs. `citationDetail` defaults to `"compact"` in Markdown mode: the envelope's `citations` array is empty and `data.citationRefs` contains each citation's `pageId`, `elementId`, and `bbox`. Add the envelope's `documentId` and `extractionFingerprint` to each reference to recover the full citation. Pass `citationDetail: "full"` to populate the envelope's `citations` array instead. The cursor preserves the chosen detail.

Fidelity reads may include a `vector_region` figure for a detected chart or fraction. The cited box identifies the crop on the original page. Read the figure's asset URI to render that region.

Paged retrieval uses deterministic fair allocation across the normalized requested-page order. Version 3 cursors authenticate and restore page order, per-page positions, current round-robin position, format, table detail, filters, inclusion overrides, budgets, extraction generation, and serializer versions. A continuation may therefore supply only the document reference and cursor. Explicit repeated selectors must match. Permanently oversized items produce an omission and are advanced. The server never returns a zero-progress cursor.

The full Markdown string appears once in structured content. Compact text contains a bounded summary, resource URI, and continuation instructions. Complete wire-size accounting includes the protocol wrapper, envelope, structured Markdown, compact text, citations, warnings, omissions, and resource links.

## `pdf_get_element`

Accepts `{ documentId, extractionFingerprint }` or one-shot `source`, plus `elementId`. When using explicit document references, `extractionFingerprint` is mandatory; missing or unavailable-generation IDs return `stale_reference` and never resolve by ordinal in another generation.

For tables, optional `tableSelection` uses one-based inclusive row and column bounds within canonical table dimensions. Omitted bounds select the canonical range; reversed or out-of-bounds selections return `INVALID_TABLE_SELECTION`. `includeHeaders` defaults to true. `tableDetail` defaults to `"full"`, retaining canonical row numbers, column numbers, cell IDs, spans, and per-cell bounding boxes; set `tableDetail: "compact"` to omit per-cell arrays while keeping full selected rows, text, table bbox, and citations. Responses also include `tableContext` (verbatim immediately preceding `title` and `units` blocks, canonical `headers`, `contextElementIds`, and combined `sourceBbox`) when supported by the page. Changing `tableDetail` or `tableSelection` on a continuation returns `changed_cursor_arguments`. Non-table elements reject table selections. Results report total dimensions, selected range, context rows, and partial status.

When a slice continues, canonical header rows may repeat as `contextRow: true`. They count fully toward budgets but do not advance canonical progress. A response containing only repeated context is invalid. Oversized rows are omitted explicitly rather than silently truncated, and the signed cursor continues only when new selected content or a progress-bearing omission remains.

## `pdf_render_page`

Accepts `{ documentId, extractionFingerprint }` or one-shot `source`, plus `page` and optional `bbox`. Renders a full page or bounding box with format `auto`, `png`, or `jpeg`, bounded dimension, image budget, and `imageDelivery`.

- `auto` image delivery returns a resource link because the selected MCP protocol does not negotiate a generic inline-image capability.
- `inline` returns image content only when explicitly requested and within both full wire `responseBytes` and `estimatedTokens` (measured consistently as non-image envelope UTF-8 bytes divided by four plus pixel-based `estimatedImageTokens`). If an inline image exceeds budget, it falls back to a resource link with `inline_image_omitted`.
- `resource` returns an immutable read-only URI.
- The compact text block always contains the URI.

Full-page auto format is PNG. A crop on a page classified as visual may use JPEG quality 0.75. When `format` is `auto` (or omitted) and `imageDelivery` is `inline`, an auto-selected PNG that exceeds `responseBytes` may fall back to JPEG quality 0.75 before downgrading to a resource link, with the actual `mimeType` reflected in both content and structured data. Explicit `png` or `jpeg` requests are never converted to another format.

## `pdf_verify_claim`

Verifies a factual or quantitative `claim` (1–2,000 characters) against 1–12 cited canonical `elementIds` from `{ documentId, extractionFingerprint }` or a one-shot `source`. Missing or mismatched `elementIds` fail with `stale_reference`.

- **Stage 1 (Always-On Local Deterministic):** Checks cited element existence, numeric grounding, table unit/scale resolution (`(in thousands/millions/billions)`), accounting-negative sign fidelity (`(15.0)` vs `+15.0`), temporal/year matching, and derived arithmetic (`sum`, `difference`, `ratio`, `share %`, `% change`). Hard contradictions short-circuit locally in `~0–1 ms` with zero network calls.
- **Stage 2 (Opt-In Remote Decision Models):** `provider` accepts `"auto"`, `"deterministic"`, `"jev"` (TypeSafe AI `Jev` via `TYPESAFE_API_KEY`), `"gemini-decisions"` (`GEMINI_API_KEY`), or `"openai-compat"` (`OPENAI_API_KEY`). **Privacy by default:** `provider: "auto"` (the default) stays strictly offline deterministic even if API keys are set, unless `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` (or `--allow-remote-verify`) is explicitly enabled or a remote `provider` (`"jev"`, `"gemini-decisions"`, or `"openai-compat"`) is explicitly passed. Optional `threshold` (0.5–0.99, default `0.75`) controls the Stage 2 acceptance threshold.
- **Result & Signed Attestation:** Returns `verdict` (`"supported"`, `"unsubstantiated"`, or `"contradicted"`), `confidence`, `stage` (`"deterministic"` or `"semantic"`), `provider`, `model`, `rationale`, `findings`, `verifiedElementIds`, `sourceDigests`, optional `probabilities`/`usage`, and a domain-separated HMAC-SHA256 `attestation` binding `claimSha256`, `verdict`, `documentId`, `extractionFingerprint`, `elementIds`, and `sourceDigests`.

## `pdf_close`

Releases a handle by `{ sourceId }` alone or by `{ documentId, extractionFingerprint }`. With exactly one handle for a generation, `sourceId` may be omitted when passing `{ documentId, extractionFingerprint }`. With multiple handles, omitting `sourceId` returns `SOURCE_HANDLE_REQUIRED`. A repeated close returns `SOURCE_HANDLE_ALREADY_CLOSED`; an unknown or foreign-process handle returns `SOURCE_HANDLE_UNKNOWN`. Closing one handle never invalidates another handle sharing the same generation.

The final close prevents new operations, waits for existing operation leases, releases the generation lease, and removes process-local state. Persistent data is retained unless `deleteCache: true`. Deletion fails atomically with `CACHE_GENERATION_IN_USE` while another handle or operation remains.

## Canonical element records

All public bounding boxes are `{ x, y, width, height }` in displayed-page PDF points, with a top-left origin. Link `text` is string or null. Internal link destinations are structured as `named`, `explicit`, or `unresolved` with bounded name, page, x, y, and zoom fields. External URLs and internal destinations are distinct. Annotation elements preserve normalized subtype, text, bbox, author, dates, RGB color, flags, reply relationship, support status, and PDF.js provenance where available.

Page visual signals expose text presence, raster count and coverage, vector paint count and coverage, annotation count, and warnings. Each coverage measurement is labeled `exact`, `approximate`, or `unknown`. Meaningful vector-only pages are not blank. Unknown visual pages expose `visual_unknown` and a deferred generation-bound page visual.

## Parser errors

Malformed input uses one schema-enforced code:

- `PDF_INVALID_SIGNATURE`
- `PDF_TRUNCATED`
- `PDF_INVALID_XREF`
- `PDF_INVALID_STARTXREF`
- `PDF_UNSUPPORTED_ENCRYPTION`
- `PDF_PASSWORD_REQUIRED`
- `PDF_DECOMPRESSION_LIMIT`
- `PDF_PAGE_LIMIT`
- `PDF_PARSER_TIMEOUT`
- `PDF_PARSER_CRASH`
- `PDF_UNSUPPORTED_FEATURE`
- `PDF_MALFORMED_UNKNOWN`

Each code maps to one sanitized category and safe message with retry, password, and configuration-change flags. Raw parser stderr, exception text, stack traces, and local paths are never public fields. Unknown backend errors use `PDF_MALFORMED_UNKNOWN`; worker protocol failures use `PDF_PARSER_CRASH`.

## Resource errors

Resource reads use structured tool or MCP resource errors for `closed_document`, `process_local_resource_expired`, `deleted_generation`, `evicted_generation`, `corrupt_generation`, `stale_extraction_fingerprint`, `stale_markdown_resource`, `cache_generation_missing`, and `missing_asset`. Old URIs are never regenerated under a new extraction or serializer fingerprint.

Complete Markdown resources use full table detail. Generation is atomic and bounded by configured bytes, time, buffer usage, element count, table rows, table cells, and derived-cache entry size. A complete resource is never silently truncated. Limit failures direct callers to paged Markdown retrieval.

## Default budgets

Defaults are 8,000 estimated text tokens, 1,000,000 response bytes, 20 pages, 200 blocks, 20 tables, 10 figures, 4 renders, and 1,200 image pixels. Hard ceilings are 32,000 tokens, 4,000,000 bytes, 100 pages, 2,000 blocks, 200 tables, 100 figures, 20 renders, and 4,096 pixels. Oversized items are omitted and reported.

Text estimates use UTF-8 bytes divided by four. Image estimates use pixels divided by 750. Both are advisory and are named in results. Exact final serialization remains the hard wire-size check.
