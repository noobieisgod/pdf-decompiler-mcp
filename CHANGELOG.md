# Changelog

## [4.0.1]

Post-release adversarial audit fixes across runtime stability, security, Claim Gate privacy, packaging, and documentation:

- **Linux CI `prlimit` & Subprocess Memory Fix:** Corrected Linux `prlimit --as` / address-space enforcement so isolated worker subprocesses initialize reliably under Linux CI memory caps.
- **ONNX PP-OCR End-to-End & Pinned SHA-256 Models:** Fixed pure-Node PP-OCR worker (`src/extract/ppocr-worker.mjs`, `src/extract/ocr-onnx-node.mjs`) end-to-end execution and pinned `src/extract/ocr-models.mjs` to ModelScope commit `b8ff564a23de421e7144385bfe120fe2bb869932` with mandatory SHA-256 digest verification for `ch_PP-OCRv5_det_mobile.onnx` and `ch_PP-OCRv5_rec_mobile.onnx`.
- **Optional `onnxruntime-node` Peer Dependency (~293 MB Lighter Default Install):** Moved `onnxruntime-node` out of default installation into optional `peerDependencies` (`npm install onnxruntime-node` + `pdf-decompiler ocr install` when pure-Node ONNX OCR is desired).
- **PDFium Page Handle Leak Fix:** Deterministic cleanup of PDFium page handles after page raster rendering (`src/backend/pdfium-runtime.mjs`) to prevent native WASM handle/memory leaks on multi-page workloads.
- **Lazy PDF.js Vector Extraction & Form XObject Support:** Deferred DrawOPS CTM vector extraction (`src/backend/hybrid-document-backend.mjs`, `src/backend/pdfjs-vectors.mjs`) until table/visual analysis needs vectors and added Form XObject traversal.
- **`hidden_text_suspected` Prompt-Injection Fix:** Fixed microscopic/off-page prompt-injection detection across text spans and multi-span joins (`src/extract/page-processor.mjs`).
- **Cache Locking & `semantic.bin` Binary Persistence Fixes:** Hardened per-generation lock serialization and packed `Float32Array` (`semantic.bin`) cache read/write integrity.
- **IPv6 SSRF & `roots/list` Confinement:** Expanded `ipDenied` to block `::/96`, `::ffff:0:0:0/96` (parsed IPv4-mapped), `100::/64`, and `2001::/32` alongside private/ULA/NAT64 ranges, enforced fail-closed IP parsing and overall wall-clock download timeouts (`src/security/source.mjs`), and confined MCP `roots/list` workspace roots so client roots never widen `--allow-root` or bypass `--deny-root`.
- **Verifiable Claim Gate Privacy-by-Default & Stage 1/Stage 2 Fixes:** Made `provider: "auto"` strictly offline deterministic by default (outbound calls to TypeSafe AI `Jev` or other Stage 2 models occur only with `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` / `--allow-remote-verify` or explicit remote `provider: "jev"|"gemini-decisions"|"openai-compat"`), hardened Stage 1/Stage 2 checks, and removed the unimplemented `local-onnx` stub adapter.
- **Stop Hook Canonical ID & Fail-Closed Claim Binding:** Updated `examples/hooks/verify-claims-hook.mjs`, `pdf-decompiler gate`, and `src/verify/attestation.mjs` to use domain-separated HMAC-SHA256 signing keys, bind `claimSha256` to verified claims, match canonical element/document IDs accurately, and fail closed on missing keys, invalid signatures, or non-`supported` verdicts.
- **CLI `parseArgs` & VS Code `servers` Schema:** Fixed CLI flag parsing (`--ocr-engine tesseract|rapidocr|onnx`, `--allow-remote-verify`, `--cache-mode`, with CLI subcommands defaulting to `persistent` cache) and updated `pdf-decompiler setup --client vscode` to emit `"servers"` with `"type": "stdio"`.
- **Docs, CI & Cross-Platform Packaging Parity:** Updated `scripts/verify-packages.mjs`, `docs/`, `SECURITY.md`, `skills/pdf-decompiler/SKILL.md`, and `README.md` to match the v4.0.1 Apache-2.0 10-tool surface (`pdf-decompiler`).

## 4.0.0

- **Permissive Apache-2.0 Relicensing & PDFium WASM Backend (`EXTRACTION_REVISION = 41`):** Replaced AGPL `mupdf` with `@hyzyla/pdfium` (MIT / BSD-3-Clause Chromium PDFium WASM) and PDF.js v5 DrawOPS CTM vector path extraction (`src/backend/pdfium-runtime.mjs`, `src/backend/pdfjs-vectors.mjs`). Zero copyleft runtime dependencies (`npm run license:check` enforces permissive-only dependencies). Beat MuPDF across every category on the frozen 90-PDF blind held-out olmOCR split (`50.8% -> 53.2%` micro, `+5.6 pp` multi-column, `+1.9 pp` tables).
- **Verifiable Claim Gate (`pdf_verify_claim`, `pdf-decompiler verify` / `gate`, `pdf-decompiler/verify`):** Two-stage factual & quantitative verification combining Stage 1 local deterministic checks (numeric grounding, table `(in millions)` unit scaling, accounting-negative sign fidelity, temporal/year matching, derived math `sum/diff/ratio/% change`) with Stage 2 opt-in semantic decision models (live-verified **TypeSafe AI `Jev`**, `12/12` precision/recall in `1.15 s`, plus pluggable `gemini-decisions` and `openai-compat` adapters), HMAC-SHA256 signed attestations (`signAttestation`/`verifyAttestation`), and an opt-in Stop Hook (`examples/hooks/verify-claims-hook.mjs`).
- **Three Surfaces from One Package (`pdf-decompiler`, keeping `pdf-decompiler-mcp` alias):**
  - Unified CLI (`mcp`, `setup`, `inspect`, `search`, `read`, `table`, `crop`, `verify`, `gate`, `ocr install`, `doctor`)
  - Agent Skill (`skills/pdf-decompiler/SKILL.md`)
  - v4.0 MCP Server (`SCHEMA_VERSION = 4.0.0`, 10 tools): one-shot `source` path calls with automatic session handle reuse, bounded `pdf_search_folder` (up to 32 PDFs), `pdf_verify_claim`, `pdf_close({ sourceId })`, default compact citations, structured `detail: "compact"`, MCP `roots/list` workspace auto-authorization, and `hidden_text_suspected` prompt-injection diagnostics.
- **Zero-Python Pure-Node ONNX PP-OCR (`ocrEngine: "onnx"`):** Added optional `onnxruntime-node` PP-OCR worker (`src/extract/ppocr-worker.mjs`, `src/extract/ocr-models.mjs`, `pdf-decompiler ocr install`) running Apache-2.0 PP-OCR models directly over RGBA buffers without Python, keeping Tesseract CLI as default fallback.
- **Retrieval, Runtime & Extraction Overhaul:** Inverted postings BM25 index (`BM25_INDEX_VERSION = 5`) with recursive nested outline indexing and field boosts; length-sorted semantic batching + packed binary `Float32Array` (`semantic.bin`) cache + RRF grouped-vs-ungrouped ID deduplication; pooled idle-timed clipped render worker; adaptive Windows worker polling; 32×32 occupancy-grid `rasterCoverage`, preserved `rowSpan` on empty-row pruning, and currency-column merging.

## 3.3.1

- Detect unmapped or corrupted native font encodings (`U+FFFD` / control-character glyphs) via MuPDF without false-triggering on intentionally mapped Private Use Area (`U+E000`–`U+F8FF`) text (`EXTRACTION_REVISION = 39`).
- Separate fast trustworthy native/outline indexing from expensive OCR on large multi-page documents (`ocr_deferred_large_document`), support atomic on-demand page OCR recovery via scoped `pdf_open`, and report `search_text_coverage_incomplete` whenever unprocessed or uncertain pages remain in scope.
- Merge horizontally contiguous shaded row bands in vector table extraction (preserving detached period headers and excluding trailing footnotes) and attach optional verbatim `tableContext` (`title`, `units`, `headers`, `matchedRows`, `sourceBbox`) on `pdf_search` and `pdf_get_element` table results.

## 3.3.0

- Index source spans during text layout to avoid repeated scans on dense pages.
- Reuse formatted Markdown fragments for both budget checks and paged output.
- Measure complete response budgets with one serialization pass.
- Recover omitted signs in low-confidence borderless table cells from a higher-resolution crop.
- Recover borderless table rows when their labels drift slightly and the numeric columns stay aligned.
- Confirm an unread digit with a single-line OCR pass while retaining the scanned table's uncertainty warning.
- Open PDFs whose latest cross-reference section is empty and links to a previous section.
- Fit more search results in tight budgets with opt-in compact citations.
- Improve reading order on dense, multi-column pages and recover ruled and borderless native tables with source coordinates.
- Offer optional offline RapidOCR with locally installed PP-OCRv6 Small models. Keep Tesseract as the default.
- Recover ruled scanned tables with grid and booktabs layouts.
- Sample aggregate parser and OCR worker memory and terminate descendants on timeout or a sampled violation.
- Batch pinned FP32 embeddings and return schema-valid semantic-only search results.
- Open legacy PDFs whose cross-reference tables use CR-only (`\r`) line endings.
- Bridge segmented column-spacer rules and recover detached year/super-headers so multi-year financial tables stay aligned in a single table (`EXTRACTION_REVISION = 36`).
- Keep adjacent full-width booktabs rules separate across narrow positive gutters (`EXTRACTION_REVISION = 37`).
- Use the standalone rule width cutoff when bridging segmented rules so independent booktabs tables on narrow pages stay separate (`EXTRACTION_REVISION = 38`).
- Add opt-in `tableDetail: "compact"` on `pdf_get_element` while keeping `tableDetail: "full"` and strict bounds validation as the default.
- Preserve explicit `png`/`jpeg` format requests on `pdf_render_page` (bounding JPEG fallback to `format: "auto"`/omitted) and apply one consistent pixel-based token estimator (`non-image text bytes/4 + pixels/750`) across inline admission and reported `budget.usage.estimatedTokens`.
- Add an offline self-serve verified-citation demo (`examples/demo-verified-citations.mjs`) with an original 24-page sample report (`evaluation/samples/sample-annual-report.pdf`), crop proof, and walkthrough GIF.

## 3.2.0

- Restore cached documents without decoding figures. Read and verify each image when its resource is requested.
- Reuse verified PDF bytes on cache hits and verify cached source files before serving them after a restart.
- Recover faint ruled tables and retry uncertain OCR within the table crop, including on skewed scans.
- Reconstruct borderless numeric tables from scans and retain cell citations for signed and decimal values.
- Restore native table headers and preserve the order of adjacent tables and trailing notes.
- Add cited, on-demand crops for detected vector charts and fractions in fidelity reads.
- Keep split OCR numbers in their financial table cells and warn about ambiguous spacing.
- Read both sides of scanned spreads separately and recover aligned financial rows with cell citations.
- Extract cells from ruled scanned tables and highlight a unique matching cell in keyword and phrase search.
- Recover dense scans with a higher-resolution OCR retry.
- Straighten slightly skewed scans for OCR while preserving original page citations.
- Retry OCR at a higher resolution on small scanned pages.
- Keep high-confidence numbers searchable on numeric-heavy scans.
- Read scanned columns separately and cite each column's text in its own region.
- Recover text from sideways and upside-down scans while citing the original page coordinates.

- Select local Tesseract language packs for scanned PDFs and validate OCR text across scripts.

- Center search excerpts on the cited match so surrounding text cannot hide the evidence.

- Use the page index for selected-page reads and continuations.

- Read native vertical Japanese columns from right to left and cite their visible page regions.

- Search across two to eight open PDFs in one call, with ranked matches and exact document and page citations.

- Recover tagged table cells in semantic row and column order, including cells nested in untagged marked content.
- Keep PDF workers inside the Linux memory cap by reducing native allocator reservations and releasing unused page rasters.
- Pass PDF bytes directly to the isolated extraction worker, avoiding a temporary copy of the source.
- Pass PDF bytes directly to the render worker as well, keeping the complete source out of its temporary directory.
- Start page rendering without loading PDF.js when MuPDF handles the image.

## 3.1.1

- Fix PDF extraction when npm hoists dependencies or optional native canvas packages are omitted.
- Add selected pages to an active PDF without loading the source again or opening another handle.
- Use explicit WebAssembly bounds checks in memory-limited Linux workers so MuPDF can start within the address-space limit.

## 3.1.0

- Updated the MCP SDK, Zod, and packaging dependencies to patched versions.

- Phrase search now matches text inside unspaced Chinese and Japanese sentences.

- Decode PDFs that depend on bundled Adobe character maps, including Chinese and Japanese composite fonts.

- Store term positions and neighbor references once to reduce keyword index size and load time.

- Load or build the keyword index on the first search so page-only reads skip the work.

- Added page-ranked lexical search with one cited excerpt per page.

- Reuse a bounded amount of page text between header detection and extraction to avoid parsing it twice.

- No-cache opens keep PDF bytes and extraction indexes in memory instead of writing a duplicate disk generation.

- Search reports text coverage gaps and warns when a search with no hits may have missed unread pages.

- Opening a new page range on an active PDF now fills the requested pages without extracting unrelated pages.

- Added phrase search for ordered, consecutive words, with citations to the matching elements.

- Search now reuses the cached term positions to score queries without recounting every token.

- Automatic OCR now searches large image regions on pages with sparse native text and retains the native text.

- Added compact Markdown citations that share document identifiers while preserving element locations.

- Explain why text retrieval is empty on image-only pages and point readers to the page renderer.

- Added a `doctor` command and server-level text-first workflow instructions.
- Added two licensed real-world evaluation PDFs plus an external, checksum-recorded TSMC annual-report sample.
- Separated blocking Windows CI from visible best-effort macOS, Linux, and Linux OCR status.
- Simplified the README opening and added copyable desktop-client configuration.

## 3.0.0

- Renamed Lightweight PDF MCP for Claude AI to PDF Decompiler MCP.
- Replaced the one-call `extract_pdf_content` interface with seven composable tools.
- Added exact extraction generations, canonical records, citations, immutable resources, hard budgets, signed cursors, partial decomposition, content-addressed cache, BM25, and optional pinned semantic retrieval.
- Changed local-file access from permissive behavior to deny-by-default allow roots with real-path enforcement.
- Added persistent, ephemeral, and no-cache lifecycle modes.
- Migrated to the official MCP TypeScript SDK v2 packages and Node.js 22 or 24.
- Added npm and MCPB inspection, generated schemas, an SPDX SBOM, checksums, security tests, cross-platform CI, and complete migration documentation.
- Added canonical format version 3 and extraction revision 3 with displayed-page geometry, structured internal destinations, normalized annotation metadata, semantic heading, list, and code blocks, OCR source relationships, and explicit public output schemas.
- Added bounded raster and vector operator analysis, approximate or unknown coverage labels, deferred generation-bound page visuals, and real table, image, column, rotation, link, annotation, malformed, encrypted, and OCR fixtures.
- Added deterministic Markdown projection without another extraction backend. Paged Markdown is budgeted once in structured content, while complete generation-bound exports use full tables, atomic cache publication, checksums, independent serializer fingerprints, and hard generation limits.
- Added one-based inclusive table slicing with resumable signed cursors, repeated header context, and canonical cell identity.
- Added fair round-robin multi-page budgeting, grouped BM25 context, warning deduplication, and separate document, requested-scope, and retrieval completion fields.
- Fixed required OCR for native pages containing raster text, table-of-contents false positives, and prototype-named BM25 terms.
- Corrected textual and spread-table recovery, section-bounded column order, OCR confidence and provenance, cursor-only page continuation, open completion semantics, and independent complete-response byte and token enforcement under canonical format 4.
- Added enumerated sanitized parser failures and top-level worker containment for rejection, exception, timeout, crash, missing output, malformed output, and stderr noise.
- Added independent process-local source handles, safe descriptors, operation leases, atomic active-generation deletion checks, and opt-in sanitized close timing.
- Made Windows Node.js 22 and 24 the blocking CI matrix; macOS, Linux, and remote Linux OCR jobs remain best-effort until executed successfully.

Historical Git tags retain their original contents and names.
