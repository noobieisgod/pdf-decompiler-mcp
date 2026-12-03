# Architecture

PDF Decompiler (`pdf-decompiler`) is a native ESM, local-first PDF evidence, retrieval, and claim-verification engine shipping a unified CLI, Agent Skill, and local stdio MCP server (`SCHEMA_VERSION = "4.0.0"`, `EXTRACTION_REVISION = 42`). It uses the official MCP TypeScript SDK v2 packages, an Apache-2.0 hybrid **PDFium WASM** (`@hyzyla/pdfium`) and **PDF.js** (`pdfjs-dist`) extractor, a canonical generation model, a content-addressed cache, bounded retrieval, and a two-stage Verifiable Claim Gate. (MuPDF was removed in v4.0.0 to eliminate AGPL copyleft dependencies.)

## Processing flow

1. `pdf_open` (or a one-shot `source` call) validates a local real path (confined within `--allow-root` / `--deny-root`, optionally intersected with MCP `roots/list`) or a DNS-pinned HTTPS source.
2. The exact PDF bytes produce `documentId = doc_<sha256>`.
3. Schema, extractor, dependency, OCR, and relevant extraction settings produce `extractionFingerprint`.
4. An isolated child worker (`src/runtime/extract-worker.mjs`) extracts pages with hard document, page, deadline, image, output, and decompressed-result limits. Native memory enforcement is classified per platform (`prlimit --as` on Linux; sampled aggregate working-set tree termination on Windows/macOS).
5. The hybrid backend (`src/backend/hybrid-document-backend.mjs`) pairs **PDF.js** (text spans, font-encoding inspection, links, annotations, metadata, outlines, and **lazy** DrawOPS CTM vector path extraction in `src/backend/pdfjs-vectors.mjs` with Form XObject support) with **PDFium WASM** (`src/backend/pdfium-runtime.mjs`) for pooled, clipped page raster rendering and deterministic page-handle cleanup. PDF.js viewport transforms normalize text spans, annotation rectangles, links, raster placements, OCR words, and table cells into displayed-page coordinates.
6. Extraction output becomes deterministic page, block, table, cell, figure, annotation, link, asset, warning (including `hidden_text_suspected` prompt-injection diagnostics), diagnostic, and citation records.
7. An inverted-postings BM25 index (`BM25_INDEX_VERSION = 5`) is built on demand or loaded from cache. Semantic indexing (`semantic.bin` packed `Float32Array` persistence) is optional, lazy, and disabled by default.
8. Retrieval tools return bounded subsets. Signed cursors continue results without placing queries or paths in their payload.
9. Assets, renders, and derived Markdown use immutable generation-bound `pdf-decompiler://` resource URIs.
10. `pdf_verify_claim` runs Stage 1 local deterministic checks (plus Stage 2 opt-in remote decision models only when explicitly enabled) and returns a domain-separated HMAC-SHA256 signed attestation.

## Canonical format 4

Canonical format version 4 retains the format 3 geometry and semantic records while adding consistent OCR region status, word-confidence gating, corrected OCR provenance, section-bounded column order, and corrected textual and spread-table extraction. Extraction revision 6 adds automatic OCR for large image regions on sparse pages and retains the corrected diagnostics for image-only pages and disabled OCR from revision 5. Extraction revision 7 enables the bundled Adobe character maps for offline text decoding. Extraction revision 8 associates marked content with tagged table cells. Revision 10 validates multilingual OCR and includes custom language choices in the extraction fingerprint. Earlier records are re-extracted so retrieval uses the current extraction and diagnostics.

Bounding boxes use PDF points after CropBox and page rotation, with a top-left origin, x increasing right, and y increasing down. Values are rounded to three decimals. A block box is the union of valid span boxes. Coordinates within 0.5 points of a page edge may be clamped; larger invalid boxes become null with `invalid_geometry`.

Reading order uses normalized geometry, line relationships, gutters, spanning regions, and deterministic source-index and ID tie-breakers. Extraction revision 9 groups PDF.js top-to-bottom spans into page-aligned columns and emits the rightmost column first. Column, link-overlap, mixed-page, and table thresholds are named internal heuristics. Ambiguous layouts retain deterministic order and may emit `layout_ambiguous`.

Internal links use named, explicit, or unresolved destination records. Parser-provided visible text is preferred. Geometry-derived anchor text requires meaningful overlap, line-aware ordering, duplicate removal, and deterministic conflict resolution. Raw PDF.js arrays and dictionaries are never canonical data.

Visual classification reuses one bounded operator-list pass. Raster coverage is derived from image placements. Vector coverage is conservative and marked exact, approximate, or unknown. Shadings, nested forms, masks, clipping, and uncertain transforms may produce `visual_unknown`. Normal decomposition never renders a full page solely to classify it. A vector-only or unknown visual page receives a generation-bound deferred page-visual resource.

Block roles are `heading`, `text`, `list`, or `code`. OCR origin is represented independently from role and always uses `extractionMethod: "ocr"`. Image-region OCR points to the canonical figure that produced it and is ordered directly after that figure. Page OCR reports region counts and accepted, partial, rejected, or not-attempted status. Invalid OCR source references and rejected OCR are removed instead of becoming dangling or searchable public records. Extraction revision 11 lets Tesseract's optional orientation model suggest a retry after rejected OCR. Accepted words retain their upright reading order and are mapped back to the original displayed-page coordinates. Revision 12 uses Tesseract's automatic layout for scans, checks repeated wide gaps with the native layout engine, and can retry with uniform-block recognition. Revision 13 counts numeric tokens toward OCR text quality when the numeric words meet a higher confidence threshold.

Extraction revision 14 can render a rejected small raster page again at a higher resolution. Both attempts share the OCR time limit, and accepted citations use the original page coordinates.

Extraction revision 15 estimates slight skew on scanned pages from the alignment of dark pixels. It tries the straightened image within the OCR budget and maps accepted text boxes back to the original page.

Extraction revision 16 extends the resolution retry to dense full-size scans. It tries the smaller retry first when applicable, then can render at up to 1,800 pixels within the same OCR time budget. A smaller caller-selected image limit still applies.

Extraction revision 17 supplies Tesseract with the physical raster DPI at higher resolutions. It uses intersecting rules to recover rectangular table cells from unskewed page scans. OCR words must overlap their assigned cells, and accepted cells retain their original page coordinates.

Extraction revision 18 recognizes the two halves of a raster spread when a clear central gutter separates them. Each crop stays within the raster limit, shares the page OCR time budget, and maps back to the original page. The server preserves left-to-right spread order. Repeated rows with several right-aligned numeric columns can form a borderless table. A warning identifies scanned tables with low-confidence numbers.

Extraction revision 19 keeps number fragments in their original cell when other rows establish the numeric columns. It retains the recognized spacing and warns when that spacing is ambiguous.

Extraction revision 20 uses connected vector paths and nearby labels to locate charts. A short rule with operands above and below and a nearby relation can identify a fraction. Recognized fraction text stays in native blocks. Both kinds of region get bounded, deferred render assets for fidelity reads.

Extraction revision 21 associates headers with regularly spaced numeric rows using the stable right edge of each column. It preserves native text exactly and keeps each side's content together on table spreads.

Extraction revision 22 extends borderless numeric table recovery to individual scanned pages. Complete headers and repeated right-aligned rows can explain why otherwise confident OCR failed the prose check. When these tables account for most recognized words, extraction can accept that result before starting additional OCR processes. Each cell retains its recognized text and page coordinates.

Extraction revision 23 detects faint rules in scanned numeric tables. When the first OCR pass misses cells or misreads uncertain numbers, it can rerender one table crop at higher resolution within the same OCR budget. Deskewed table and cell boxes are mapped back to the original displayed page.

Extraction revision 24 can reread one malformed number in an isolated ruled cell. It accepts the replacement when both readings of the crop agree and every previously readable digit and punctuation mark stays intact. The table keeps its uncertainty warning.

Extraction revision 25 allows a small label indent and a slightly wider final header in scanned borderless tables. The number columns still have to agree with the established right edges.

Extraction revision 26 retries one borderless table crop when a numeric cell has low confidence. A replacement can add a sign when its digits, punctuation, and position agree with the first reading. The cell box covers the sign and the table retains its uncertainty warning.

Extraction revision 32 merges horizontally contiguous native spans into visual cell chunks before table anchoring, rejects wide sparse or multi-column prose grids as tables, replaces fixed-point two-column ordering with font-scaled recursive XY-Cut++ spatial segmentation prior to paragraph merging, propagates `spreadBoundary` for multi-table tagged spreads, and updates Markdown serializer revision 3 to stop double-escaping apostrophes while preserving HTML tag and Markdown link/image injection escapes. See [Layout experiments](LAYOUT-EXPERIMENTS.md).

Extraction revision 33 adds bounded MuPDF page-vector extraction (`withMupdfPageVectors`, capped at 4,096 vectors and 50,000 lazily walked glyphs) and a two-tier generalized vector table engine (`src/extract/vector-lattice-tables.mjs`) that reconstructs ruled horizontal/vertical lattices (with missing-edge `rowSpan`/`columnSpan` detection, empty-gutter pruning, and exact NFC character-conserving MuPDF word splitting for packed multi-column spans) and horizontal-ruled booktabs tables (with caption separation, body X-projection column gutters, spanning super-headers, and newspaper prose-grid negative guards) while preserving banded financial tables (`readBands`) and PDF.js-only fallback. See [Vector table experiments](TABLE-EXPERIMENTS.md).

Extraction revision 34 hardens vector table bounds (`VECTOR_TABLE_LIMITS`, abort-early fail-soft vector/glyph sentinels in `withMupdfPageVectors`, post-expansion row/cell caps, `O(log(R+C))` cell-grid indexing, and exact `assignedSources` text preservation), caps initial OCR and visual-fallback render scale on oversized-coordinate pages (`Math.max(viewport.width, viewport.height) > maxOcrRetryDim`, resolving the OmniDocBench `7,606.5 × 10,756.5 pt` `subprocess_memory_limit` failure without changing memory limits), and requires alphabetic prose on the right side of wide OCR gutters in `src/extract/ocr.mjs` so scanned financial tables are not split into bare-number column strips before `extractScannedTables`.

Extraction revision 35 (historical v3.x) added a bounded opt-in local RapidOCR provider (`ocrEngine: 'rapidocr'`, keeping `'tesseract'` as default; configured via `PDF_DECOMPILER_OCR_ENGINE`, `PDF_DECOMPILER_RAPIDOCR_PYTHON`, `PDF_DECOMPILER_OCR_THREADS` or `--ocr-engine`, `--rapidocr-python`, `--ocr-threads`) running offline in an isolated `python -I` worker (`src/extract/rapidocr-worker.py`, `src/extract/ocr-rapidocr.mjs`), plus bounded raster rule extraction (`src/extract/raster-rules.mjs`). See [OCR experiments](OCR-EXPERIMENTS.md) and [Vector table experiments](TABLE-EXPERIMENTS.md).

### v4.0+ Hybrid PDFium WASM + PDF.js Backend (introduced in extraction revision 41)

- **Apache-2.0 hybrid backend (`src/backend/hybrid-document-backend.mjs`):** Replaces AGPL MuPDF with Chromium **PDFium WASM** (`@hyzyla/pdfium`, `src/backend/pdfium-runtime.mjs`) for pooled, clipped page raster rendering (with deterministic page-handle cleanup after each render) and **PDF.js** (`pdfjs-dist`, `src/backend/pdfjs-backend.mjs`, `src/backend/pdfjs-vectors.mjs`) for text spans, font-encoding inspection, links, annotations, metadata, outlines, and **lazy** DrawOPS CTM vector path extraction (including Form XObjects, initialized only when vector evidence is needed).
- **Pure-Node ONNX PP-OCR (`ocrEngine: "onnx"`):** In addition to default Tesseract CLI and opt-in Python RapidOCR, v4.0+ adds an isolated pure-Node ONNX PP-OCR worker (`src/extract/ppocr-worker.mjs`, `src/extract/ocr-onnx-node.mjs`) backed by the optional peer dependency `onnxruntime-node` and pinned-commit SHA-256 verified Apache-2.0 PP-OCRv5 mobile models (`src/extract/ocr-models.mjs`, installed via `pdf-decompiler ocr install`).
- **Prompt-injection & encoding diagnostics:** `src/extract/page-processor.mjs` emits `hidden_text_suspected` when microscopic (`<2 pt`) or off-page text exceeds threshold or matches prompt-injection patterns, and `unmapped_font_encoding` when PDF.js text spans contain high ratios of replacement/control characters without flagging intentional Private Use Area glyphs.

## Verifiable Claim Gate (`src/verify/`)

- **Stage 1 — Local Deterministic Verification (`src/verify/deterministic.mjs`):** Validates that cited `elementIds` exist in the exact canonical generation, verifies numeric grounding against source text and `tableContext`, checks table scale units (`(in thousands/millions/billions)`), accounting-negative signs `(15.0)`, temporal/year matching, and derived arithmetic (`sum`, `difference`, `ratio`, `share %`, `% change`). Hard contradictions resolve locally in `~0–1 ms`.
- **Stage 2 — Opt-In Remote Decision Models (`src/verify/claim-gate.mjs`):** `provider: "auto"` stays strictly offline deterministic unless `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` (or `--allow-remote-verify`) is explicitly set, or a remote provider (`"jev"`, `"gemini-decisions"`, `"openai-compat"`) is explicitly selected.
- **Cryptographic Attestation (`src/verify/attestation.mjs`):** Signs verdicts with domain-separated HMAC-SHA256 keys (distinct from cursor-signing keys) binding `claimSha256`, `verdict`, `confidence`, `provider`, `documentId`, `extractionFingerprint`, `elementIds`, and `sourceDigests`, verifiable offline via `verifyAttestation()` (`pdf-decompiler/verify`), `pdf-decompiler gate`, and `examples/hooks/verify-claims-hook.mjs`.

## Canonical identity contract

Identifiers are identical when the PDF bytes, schema version, extractor version, relevant configuration fingerprint, dependency fingerprint, and deterministic dependency behavior are identical. Ordinal element IDs are not promised to survive extractor, schema, dependency, or relevant configuration changes. Content and location fingerprints supplement ordinals for comparison without enlarging the public ID.

Every external element, citation, asset, render, canonical export, and resource URI carries `extractionFingerprint`. An old reference is never resolved against a different generation. Active generation leases prevent deletion and eviction. Rebuilds use a new directory and never overwrite leased records or assets.

## Storage layout

Persistent mode uses the platform user cache directory under an owner namespace:

```text
users/<owner-fingerprint>/
  documents/<documentId>/<extractionFingerprint>/
    source.pdf
    canonical.json
    bm25.json
    assets/
    manifest.json
    leases/
  derived/<documentId>/<extractionFingerprint>/markdown/<serializerFingerprint>/
  indexes/<documentId>/<extractionFingerprint>/
  tombstones/
  locks/
  cursor-keys.json
```

Writes use a staging path followed by atomic rename. Per-generation locks serialize writers. Manifests hash the source, canonical JSON, extracted assets, and derived Markdown. Corruption invalidates the affected entry. Derived renders, Markdown exports, BM25 indexes, and semantic indexes are immutable adjuncts keyed by the exact generation.

Canonical, search-index, and Markdown invalidation are independent. A canonical change creates a new extraction generation and invalidates all derivatives. A BM25 index-version change rebuilds only BM25. A Markdown serializer change rebuilds only Markdown. The full-export serializer fingerprint contains only settings that can change complete export bytes or security behavior, so paged compact-table settings do not invalidate complete exports.

Ephemeral and no-cache modes use owner-restricted process directories outside the persistent tree. See [Privacy](PRIVACY.md) for lifecycle details.

Every successful open also creates a random process-local `sourceId`. Multiple handles can share one canonical generation while retaining independent safe descriptors. The final handle waits for existing operation leases, prevents new work from entering the closing generation, and then releases in-memory and cache leases. Source descriptors never enter canonical storage or identity inputs.

## Retrieval

BM25 (`BM25_INDEX_VERSION = 5`) tokenizes Unicode text with NFKC normalization into an inverted postings index, persists term positions and document lengths, and indexes blocks, tables and cells, OCR text, captions, annotations, metadata, and recursive nested outline entries with field boosts. Neighboring snippets use references to indexed text instead of duplicating it. The first search loads or builds the index. Page reads can use a canonical generation without reading or writing a BM25 index. Page-granularity search (`BM25_SEARCH_REVISION = 4`) prioritizes exact phrase occurrences, then page-IDF-weighted distinct-term coverage combined with soft page BM25 and best-element BM25, and anchors long non-phrase excerpts on the highest-page-IDF matched token. Ordering is score, page, reading order, then ID. Semantic search persists normalized `Float32Array` embeddings in packed binary `semantic.bin` format and scores via dot product. Hybrid search uses reciprocal-rank fusion with `k = 60` and deduplicates grouped vs. ungrouped IDs.

The three page modes are:

- `text`: omits figures unless explicitly included.
- `balanced`: includes text, tables, and captioned figures.
- `fidelity`: includes all supported elements in reading order within the requested scope.

Mode defaults are applied first, inclusion and exclusion overrides second, and hard budgets last.

`pdf_get_pages` applies a deterministic round-robin allocator to the caller's normalized page order. Its authenticated version 3 cursor carries bounded per-page positions and safe normalized selectors, never extracted text or source metadata. Conservative fragment estimates keep the candidate response bounded, then exact serialized UTF-8 bytes and estimated tokens are enforced independently. Elements, citations, resource references, and OCR relationships are indivisible fragments.

Completion has three independent meanings. `documentComplete` means every PDF page has entered the canonical generation. `requestedScopeComplete` means every page or region requested by the operation has entered that generation. `resultComplete` means the current retrieval cursor chain has no remaining output fragments.

Canonical JSON remains authoritative. Markdown is a deterministic projection selected with `pdf_get_pages.outputFormat = "markdown"` or read as a complete immutable resource. Paged Markdown appears once in `structuredContent.data.markdown`; the compact text block contains only a bounded summary, URI, and continuation instruction. Complete exports use full tables and fail with a stable Markdown error instead of truncating.

## MCP behavior

The MCP server exposes 10 tools (`SCHEMA_VERSION = "4.0.0"`) with `compact` citation/structured defaults and one-shot `source` support. All tools return a structured envelope and compact JSON text fallback. Rendering returns an inline MCP image only after explicit `imageDelivery: "inline"`. The protocol has no generic negotiated inline-image capability, so `auto` conservatively returns a resource link and a textual URI. Resources are read-only. When clients expose `roots/list`, `file://` workspace roots are intersected with configured `--allow-root` and `--deny-root` rules and never widen the server's allowlist.

The stdio entry uses the official server transport from MCP TypeScript SDK 2.x. Automated tests cover SDK client discovery and structured results, plus a raw `2025-06-18` initialization. Compatibility claims are limited to the exact versions and behaviors recorded in [Client Compatibility](CLIENT-COMPATIBILITY.md).
