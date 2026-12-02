# Changelog

## Unreleased

- Detect unmapped or corrupted native font encodings (`U+FFFD` / control-character glyphs) via MuPDF without false-triggering on intentionally mapped Private Use Area (`U+E000`–`U+F8FF`) text (`EXTRACTION_REVISION = 39`).
- Separate fast trustworthy native/outline indexing from expensive OCR on large multi-page documents (`ocr_deferred_large_document`), support atomic on-demand page OCR recovery via scoped `pdf_open`, and report `search_text_coverage_incomplete` whenever unprocessed or uncertain pages remain in scope.
- Merge horizontally contiguous shaded row bands in vector table extraction (preserving detached period headers and excluding trailing footnotes) and attach optional verbatim `tableContext` (`title`, `units`, `headers`, `matchedRows`, `sourceBbox`) on `pdf_search` and `pdf_get_element` table results.

## 3.3.0 (release candidate)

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
