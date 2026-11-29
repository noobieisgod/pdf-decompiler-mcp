# Handoff

**Last updated:** 2026-11-30 (Google Antigravity / Gemini 4 Neon — shipped Priority C vector tables rev 33 + Priority D IDF-weighted page BM25 rev 4)  
**Active branch:** `main`  
**Previous pushed commit:** `310d6ad` (`Add generalized vector lattice and booktabs table reconstruction (rev 33)` — Windows CI `46285263085` and compatibility `46285263072` both GREEN)  
**Working tree notes:** Five `schemas/*.json` files (`pdf_close.output`, `pdf_get_pages.input`, `pdf_open.output`, `pdf_render_page.input`, `pdf_render_page.output`) had pre-existing CRLF/LF-only git status entries (`git diff -w --stat` empty), plus untracked `test/fixtures/generated/desktop.ini`; left untouched per collaboration rules.

## Architecture Map

| Boundary | Key Files | Role |
| --- | --- | --- |
| Entry & MCP server | `src/index.mjs`, `src/server/create-server.mjs`, `src/server/schemas.mjs` | 7 stdio MCP tools, structured envelopes, resource URIs, `doctor` |
| Backends | `src/backend/hybrid-document-backend.mjs`, `mupdf-runtime.mjs`, `mupdf-page-data.mjs`, `pdfjs-backend.mjs` | Hybrid MuPDF + PDF.js text, geometry, struct tree, bounded page vectors (`withMupdfPageVectors`), rendering |
| Worker isolation & limits | `src/runtime/document-manager.mjs`, `extract-worker.mjs`, `render-worker.mjs`, `subprocess.mjs`, `parser-errors.mjs` | Isolated child extraction/rendering, deadlines, memory caps, sanitized codes |
| Routing & page processing | `src/extract/router.mjs`, `page-processor.mjs`, `document.mjs`, `headers-footers.mjs` | Page profiling, `filtered`/`native`/`ocr`/`visual_fallback` routing, boilerplate stripping |
| Layout & reading order | `src/extract/text.mjs` | Font-scaled line segmentation, recursive XY-Cut++ spatial segmentation, column-local paragraph merging, vertical CJK |
| Tables & vector regions | `src/extract/tables.mjs`, `vector-table.mjs`, `vector-lattice-tables.mjs`, `vector-regions.mjs`, `ocr-tables.mjs` | Tagged tables, banded financial tables (`readBands`), generalized vector lattice & booktabs tables, borderless spatial tables, scanned table recovery |
| Raster & OCR | `src/extract/ocr.mjs`, `ocr-deskew.mjs`, `ocr-spread.mjs`, `images.mjs` | Tesseract 5.5 TSV, quality/confidence gates, OSD rotation, deskew, spread split, resolution retries |
| Canonical model & Markdown | `src/model/canonical.mjs` (`EXTRACTION_REVISION = 33`), `geometry.mjs`, `src/markdown/export.mjs`, `serializer.mjs` (`MARKDOWN_SERIALIZER_REVISION = 3`) | Format 4 generation-bound records, citations, deterministic Markdown projection |
| Retrieval, budgets & cache | `src/search/bm25.mjs`, `semantic.mjs`, `src/runtime/budget.mjs`, `cursor.mjs`, `table-selection.mjs`, `src/cache/cache-manager.mjs` | NFKC BM25, optional semantic/RRF, signed v3 cursors, atomic generation cache |
| Security | `src/security/source.mjs` | Deny-by-default path roots, DNS-pinned HTTPS, preflight checks |

## What Was Just Completed (Verified)

1. **Priority B (Layout, False-Table Guards, and Markdown Escaping — `9149f21` + `af43721`, CI green):**
   - Recursive XY-Cut++, visual-chunk table guards, safe Markdown escaping (`MARKDOWN_SERIALIZER_REVISION = 3`, `EXTRACTION_REVISION = 32`).
   - Blind held-out olmOCR (90 PDFs, 421 tests): `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, Micro `27.3% -> 46.1%`. See [docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md).
2. **Priority C — Native Generalized Vector Lattice + Booktabs Table Engine (`EXTRACTION_REVISION = 33`, verified end-to-end):**
   - Added bounded callback `withMupdfPageVectors` (`MAX_PAGE_VECTORS = 4096`, `MAX_PAGE_GLYPHS = 50_000`, lazy `onChar` walk) in `src/backend/mupdf-page-data.mjs` and wired it through `src/backend/hybrid-document-backend.mjs`.
   - Implemented two-tier generalized vector table recovery in `src/extract/vector-lattice-tables.mjs` (re-exported from `src/extract/vector-table.mjs`) and integrated into `src/extract/page-processor.mjs` after `extractStructTables` and `recoverVectorTable` (`readBands`) and before borderless `detectTables`.
   - **Verified end-to-end production results (`DocumentManager` -> isolated worker -> `getPages` Markdown, official olmOCR evaluator):**
     - **DEV (90 PDFs, 447 tests):** `tables` `34.5% -> 64.5%` (+30.0 pp vs rev 32; +33.6 pp vs `4d342e4`), `multi_column` `70.5%`, `long_tiny_text` `53.9%`, `headers_footers` `51.7%`; Micro `53.2% -> 60.4%` (`270/447`); Macro `52.9% -> 60.2%`.
     - **Blind Held-Out (90 unseen PDFs, 421 tests):** `tables` `39.4% -> 52.9%` (+13.5 pp vs rev 32; +14.4 pp vs `4d342e4`), `multi_column` `57.1%`, `long_tiny_text` `47.2% -> 49.6%`, `headers_footers` `31.2%`; Micro `46.1% -> 49.9%` (`210/421`, +22.6 pp vs `4d342e4`); Macro `44.0% -> 47.7%`.
   - Added unit tests for lattice spans, packed-span word splitting, empty-gutter pruning, booktabs headers, and newspaper prose-grid negative controls in `test/extraction-correctness.test.mjs`; regenerated JSON schemas (`npm run schemas:generate`).
   - Full details in [docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md).
   - **Validation passed:** `npm test` (111 pass, 0 fail, 15 skipped), `npm run test:local-pdfs`, `node scripts/test-local-pdfs.mjs corrective`, `npm run check`, `npm run docs:check`, `npm run fixtures:verify`, `npm run evaluation:verify`, `npm run license:check`.
3. **Priority D — Language-Agnostic IDF-Weighted Page BM25 & High-IDF Snippet Anchoring (`BM25_SEARCH_REVISION = 4`, verified):**
   - Fixed unweighted `b.terms.size` page ranking and earliest-token (`Math.min`) snippet anchoring in `src/search/bm25.mjs` while preserving persisted `BM25_INDEX_VERSION = 4` and exact-phrase priority.
   - Verified on 19 FinanceBench questions (9 DEV + 10 blind held-out, compact 2,000-token budget): DEV topical queries **9/9 R@5, 6/9 R@3, 3/9 R@1, MRR@5 0.5463**; DEV raw `1/9 -> 2/9` R@5 (`MRR@5 0.1111 -> 0.1333`); blind held-out raw `1/10 -> 2/10` R@5 (`MRR@5 0.0333 -> 0.0700`). See [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md).

## Prioritized Next Actions

1. **Priority A — Expanded modern local OCR evaluation & OmniDocBench nonempty failure diagnosis:**
   - Diagnose why 608/665 OmniDocBench table segments had `has_pred=False` and why 456/1,651 OmniDocBench pages were empty (`ocr.mjs` acceptance gates vs Tesseract recognition quality vs `ocr-tables.mjs`).
   - Stage pinned RapidOCR + PP-OCRv6 Small ONNX weights in an isolated local venv (outside repo or gitignored `artifacts/`), evaluate on a larger frozen stratified subset (30–50 pages across OmniDocBench books, newspapers, academic, notes, historical, CJK/EN/mixed + non-native olmOCR `old_scans`/`long_tiny_text`/`tables`), measuring per-document distributions, numeric accuracy/false-number rate, bbox validity, cold/warm latency, peak process-tree RAM, and install footprint.
   - If evidence justifies it, prototype a bounded opt-in experimental OCR provider preserving isolation, deadlines, memory caps, provenance, and numeric uncertainty warnings.
2. **Priority D — Unbiased comparative MCP retrieval evaluation (FinanceBench):**
   - Expand `scripts/benchmark-mcp-retrieval.mjs` to 15–30 frozen FinanceBench questions with unbiased query reformulation against `jztan/pdf-mcp==3.8.0` and `pypdf` BM25, measuring recall@k, citation/bbox fidelity, numerical accuracy, token/byte efficiency, latency, and peak RAM — and measure the retrieval impact of extraction revisions 32–33!
3. **Full official benchmark decision gate:**
   - Once Priority A (OCR/OmniDocBench) or Priority D (retrieval) reaches its next decision gate, consider running full olmOCR-Bench / OmniDocBench v1.6 to quantify cumulative gains across all 1,403 / 1,651 pages.

## Active Local Artifacts (Gitignored)

- `artifacts/LOCAL-ENV.md`: Verified machine-local tool, venv, dataset, and competitor paths.
- `artifacts/layout-eval-v1/`: Frozen `dev-manifest.json` and `heldout-manifest.json`, `run_eval.mjs`, `replay_layout_arms.mjs`, `replay_vector_tables.mjs`, `score_eval.py`, prototype `experimental-vector-tables.mjs`, and end-to-end outputs (`arm0-baseline-*`, `prod-dev`, `prod-heldout`, `vec-tables-v3-*`, `prod-v33-dev`, `prod-v33-heldout`).
