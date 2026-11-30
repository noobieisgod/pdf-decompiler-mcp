# Handoff

**Last updated:** 2026-11-30 16:56 +08:00 (Google Antigravity / Gemini 4 Neon — completed bounded bounds, OCR skip/memory, and FinanceBench retrieval deficit audit, `EXTRACTION_REVISION = 34`)  
**Active branch:** `main`  
**Previous pushed commit:** `ca47069` (`Document Priority A 40-page OCR evaluation and update shared session handoff`)  
**Working tree notes:** Five `schemas/*.json` files (`pdf_close.output`, `pdf_get_pages.input`, `pdf_open.output`, `pdf_render_page.input`, `pdf_render_page.output`) have pre-existing CRLF/LF-only git status entries (`git diff -w --stat` empty), plus untracked `test/fixtures/generated/desktop.ini`; left untouched per collaboration rules.

## Architecture Map

| Boundary | Key Files | Role |
| --- | --- | --- |
| Entry & MCP server | `src/index.mjs`, `src/server/create-server.mjs`, `src/server/schemas.mjs` | 7 stdio MCP tools, structured envelopes, resource URIs, `doctor` |
| Backends | `src/backend/hybrid-document-backend.mjs`, `mupdf-runtime.mjs`, `mupdf-page-data.mjs`, `pdfjs-backend.mjs` | Hybrid MuPDF + PDF.js text, geometry, struct tree, abort-early bounded page vectors (`withMupdfPageVectors`), rendering |
| Worker isolation & limits | `src/runtime/document-manager.mjs`, `extract-worker.mjs`, `render-worker.mjs`, `subprocess.mjs`, `parser-errors.mjs` | Isolated child extraction/rendering, deadlines, memory caps, sanitized codes |
| Routing & page processing | `src/extract/router.mjs`, `page-processor.mjs`, `document.mjs`, `headers-footers.mjs` | Page profiling, `filtered`/`native`/`ocr`/`visual_fallback` routing, oversized-page render-scale cap, boilerplate stripping |
| Layout & reading order | `src/extract/text.mjs` | Font-scaled line segmentation, recursive XY-Cut++ spatial segmentation, column-local paragraph merging, vertical CJK |
| Tables & vector regions | `src/extract/tables.mjs`, `vector-table.mjs`, `vector-lattice-tables.mjs`, `vector-regions.mjs`, `ocr-tables.mjs` | Tagged tables, banded financial tables (`readBands`), hardened bounded vector lattice & booktabs tables (`VECTOR_TABLE_LIMITS`), borderless spatial tables, scanned table recovery |
| Raster & OCR | `src/extract/ocr.mjs`, `ocr-deskew.mjs`, `ocr-spread.mjs`, `images.mjs` | Tesseract 5.5 TSV, prose-guarded wide-gutter column re-blocking, quality/confidence gates, OSD rotation, deskew, spread split, resolution retries |
| Canonical model & Markdown | `src/model/canonical.mjs` (`EXTRACTION_REVISION = 34`), `geometry.mjs`, `src/markdown/export.mjs`, `serializer.mjs` (`MARKDOWN_SERIALIZER_REVISION = 3`) | Format 4 generation-bound records, citations, deterministic Markdown projection |
| Retrieval, budgets & cache | `src/search/bm25.mjs` (`BM25_SEARCH_REVISION = 4`, `BM25_INDEX_VERSION = 4`), `semantic.mjs`, `src/runtime/budget.mjs`, `cursor.mjs`, `table-selection.mjs`, `src/cache/cache-manager.mjs` | NFKC BM25 with IDF-weighted page coverage & high-IDF snippet anchoring, optional semantic/RRF, signed v3 cursors, atomic generation cache |
| Security | `src/security/source.mjs` | Deny-by-default path roots, DNS-pinned HTTPS, preflight checks |

## Shipped & Verified Milestones

1. **Priority B — Layout, False-Table Guards, and Safe Markdown (`9149f21`, `af43721`, rev 32):**
   - Blind held-out olmOCR (90 unseen PDFs, 421 tests): `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, overall micro `27.3% -> 46.1%`. See [docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md).
2. **Priority C — Generalized Native Vector Lattice + Booktabs Table Engine (`310d6ad`, rev 33):**
   - End-to-end production olmOCR DEV (447 tests): `tables` `34.5% -> 64.5%` (`+30.0 pp`), micro `53.2% -> 60.4%`.
   - End-to-end production olmOCR Blind Held-Out (421 tests): `tables` `39.4% -> 52.9%` (`+13.5 pp`), `long_tiny_text` `47.2% -> 49.6%`, overall micro `46.1% -> 49.9%` (`+22.6 pp` over `4d342e4` baseline). See [docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md).
3. **Priority D — Language-Agnostic IDF-Weighted Page BM25 & High-IDF Snippet Anchoring (`baa0301`, BM25 rev 4):**
   - Verified on 19 local FinanceBench questions (compact 2,000-token budget): DEV topical **9/9 R@5 (`MRR@5 0.5463`)**; DEV raw `1/9 -> 2/9` R@5; blind held-out (10 unseen) raw `1/10 -> 2/10` R@5 (`MRR@5 0.0333 -> 0.0700`). See [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md).
4. **Bounded Audit & Hardening Milestone (`EXTRACTION_REVISION = 34`, verified):**
   - **Vector table bounds hardening:** Added abort-early vector/glyph sentinels in `withMupdfPageVectors`, exported `VECTOR_TABLE_LIMITS` in `src/extract/vector-lattice-tables.mjs` (enforcing post-expansion `maxLatticeRows = 200`, `maxBooktabsRows = 200`, `maxTableCells = 4000`, `maxRawSegments = 8192`, `maxProjectionBins = 4096`), replaced `O(items × cells)` cell scanning with `O(log(R+C))` direct `cellGrid[r][c]` lookup (`626.7 ms -> 13.9 ms`, 45× faster on 600×25 synthetic expanded stress grid), and enforced exact `assignedSources` text-preservation invariant with unit tests.
   - **OCR skip audit & masked regression fix:** Verified all 15 ordinary `npm test` skips are intentional gates (13 `PDF_DECOMPILER_TEST_OCR=1` tests + 2 Windows permission/symlink skips). Running `PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr` caught a real masked regression in `OCR splits a scanned financial spread and cites the exact reported amounts` caused by rev 32 XY-Cut++ slicing purely numeric right-hand table columns in `src/extract/ocr.mjs`; requiring alphabetic prose on the right side of wide OCR gutters restored **22/22 pass (0 skipped)**!
   - **Baseline `subprocess_memory_limit` fix:** Reproduced `jiaocaineedrop_jiaocai_needrop_en_3222.pdf` (`3.60 MiB`, MediaBox `7,606.5 × 10,756.5 pt`), which OOM'd because `page-processor.mjs` rendered an 81.8-megapixel `scale = 1` canvas right before downscaling to `1,400 px`. Capping initial render scale on oversized-coordinate pages (`baseDim > initialRenderDim`) resolved the OOM cleanly (`5.56 s`, `extractionMode: 'ocr'`, `8` elements, `0` warnings) under the unchanged 2 GiB worker memory cap.
   - **FinanceBench 19-question deficit diagnosis:** Classified all 15 raw misses in [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md): `0/15` missing extracted text (`99%–100%` unigram coverage), `0/15` budget truncation (`19/19` fit 2k budget), `3/15` page-ranking formula (`00995`, `01198`, `01279` — exact 3 cases where `pypdf` BM25 beat `v4`), `1/15` page-vs-block dilution (`01346`, `elem=4`), and `11/15` lexical vocabulary / `FYxx` gaps (missed by both Decompiler and `pypdf`). Kept `BM25_SEARCH_REVISION = 4` unchanged to preserve `9/9` DEV topical precision.

## Completed Experimental Gate (Ready for Implementation)

5. **Priority A — 40-Page Stratified OmniDocBench + 15-Page olmOCR OCR Evaluation (`ca47069`, Gate PASSED):**
   - Staged pinned `rapidocr==3.10.0` + `onnxruntime==1.32.0` (`306.3 MiB` isolated venv; `31.75 MB` bundled offline Apache-2.0 PP-OCRv6 Small ONNX weights) in gitignored `artifacts/ocr-eval-v1/.venv`.
   - **40 wins / 0 ties / 0 losses** vs Tesseract 5.5 across 20 DEV + 20 blind held-out OmniDocBench pages (10 strata); blind held-out char similarity `59.8% -> 93.9%`, numeric precision `78.2% -> 93.8%` (3× fewer false numbers), `0 / 3,793` invalid bboxes; scanned olmOCR `long_tiny_text` `21.1% -> 83.1%` (`+62.0 pp`). See [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md).
   - **Preserved unfinished provider draft:** `artifacts/ocr-eval-v1/provider-draft/rapidocr-worker.py` and `artifacts/ocr-eval-v1/provider-draft/ocr-rapidocr.mjs` (NOT yet wired into `src/`).

## Precise Next Actions for Resuming Agent

1. **Finish Priority A opt-in bounded RapidOCR provider integration:**
   - Review preserved drafts in `artifacts/ocr-eval-v1/provider-draft/`, wire `ocrEngine: 'tesseract' | 'rapidocr'` (default `'tesseract'`), `rapidocrPython`, and `ocrThreads` (`1..4`, default `2`) across `runtime.mjs`, `canonical.mjs`, `subprocess.mjs`, `extract-worker.mjs`, `document-manager.mjs`, `document.mjs`, and `page-processor.mjs`.
   - Note schema constraint verified in `src/server/schemas.mjs`: `diagnostics.ocr` only allows `ocr_low_sample_count`, while `warnings` (`WarningSchema`) accepts `{ code: 'ocr_uncertain_numbers', message }`.
   - Add unit, mock-worker timeout/malformed-output, negative-control (0 hallucinations), and gated real-RapidOCR tests; validate on the 20 blind held-out OmniDocBench pages and `olmocr-scans-15.json`.
2. **Scanned table recovery & OmniDocBench unmatched tables (Priority C phase 2):**
   - Combine opt-in RapidOCR line boxes with `ocr-tables.mjs` / borderless numeric table detection on scanned tables.
3. **Expanded head-to-head MCP retrieval benchmark (Priority D phase 2):**
   - Run `jztan/pdf-mcp==3.8.0` vs Decompiler (rev 34 / BM25 rev 4) vs `pypdf-bm25` across all 19 FinanceBench questions (`dev-9.json` + `blind-heldout-10.json`), capturing latency, RAM, citation/bbox fidelity, and numerical accuracy.
4. **Full official benchmark decision gate:**
   - After opt-in RapidOCR lands and passes subset validation, run full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 comparisons.

## Active Local Artifacts (Gitignored)

- `artifacts/LOCAL-ENV.md`: Verified machine-local toolchain, venv, dataset, and competitor inventory.
- `artifacts/layout-eval-v1/`: Frozen olmOCR DEV/held-out manifests (`90 + 90` PDFs), ablation scripts, and rev 32 / rev 33 outputs.
- `artifacts/vector-bounds-audit/`: `stress_probe.mjs`, `probe_memory_pdf.mjs`, `npm-test.log`, `npm-test-ocr.log`.
- `artifacts/financebench/`: `dev-9.json`, `blind-heldout-10.json`, 9 SEC filings, `diagnose_19_deficits.mjs`, `deficit-diagnosis-19.json`, `verify_prod_bm25_v4.mjs`, `run_pypdf_19.mjs`.
- `artifacts/ocr-eval-v1/`: Isolated `.venv` (`rapidocr==3.10.0`, `onnxruntime==1.32.0`, `psutil`, `pillow`), `omni-dev-20.json`, `omni-heldout-20.json`, `olmocr-scans-15.json`, paired evaluation scripts/outputs, and preserved `provider-draft/`.
