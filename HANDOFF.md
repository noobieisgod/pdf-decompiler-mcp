# Handoff

**Last updated:** 2026-11-30 01:20 +08:00 (Google Antigravity / Gemini 4 Neon — session checkpoint after Priorities B, C, D shipped & CI-green, and Priority A 40-page + 15-page OCR gate passed)  
**Active branch:** `main`  
**Latest pushed code commit:** `baa0301` (`Improve page BM25 ranking with IDF coverage and high-IDF snippet anchoring (rev 4)` — Windows CI `46287096605` and compatibility `46287096686` both GREEN)  
**Working tree notes:** Five `schemas/*.json` files (`pdf_close.output`, `pdf_get_pages.input`, `pdf_open.output`, `pdf_render_page.input`, `pdf_render_page.output`) have pre-existing CRLF/LF-only git status entries (`git diff -w --stat` empty), plus untracked `test/fixtures/generated/desktop.ini`; left untouched per collaboration rules. No unfinished code modifications remain under `src/`.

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
| Retrieval, budgets & cache | `src/search/bm25.mjs` (`BM25_SEARCH_REVISION = 4`, `BM25_INDEX_VERSION = 4`), `semantic.mjs`, `src/runtime/budget.mjs`, `cursor.mjs`, `table-selection.mjs`, `src/cache/cache-manager.mjs` | NFKC BM25 with IDF-weighted page coverage & high-IDF snippet anchoring, optional semantic/RRF, signed v3 cursors, atomic generation cache |
| Security | `src/security/source.mjs` | Deny-by-default path roots, DNS-pinned HTTPS, preflight checks |

## Shipped & Verified Milestones (All CI-Green on `origin/main`)

1. **Priority B — Layout, False-Table Guards, and Safe Markdown (`9149f21`, `af43721`, rev 32):**
   - Blind held-out olmOCR (90 unseen PDFs, 421 tests): `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, overall micro `27.3% -> 46.1%`. See [docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md).
2. **Priority C — Generalized Native Vector Lattice + Booktabs Table Engine (`310d6ad`, rev 33):**
   - End-to-end production olmOCR DEV (447 tests): `tables` `34.5% -> 64.5%` (`+30.0 pp`), micro `53.2% -> 60.4%`.
   - End-to-end production olmOCR Blind Held-Out (421 tests): `tables` `39.4% -> 52.9%` (`+13.5 pp`), `long_tiny_text` `47.2% -> 49.6%`, overall micro `46.1% -> 49.9%` (`+22.6 pp` over `4d342e4` baseline). See [docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md).
3. **Priority D — Language-Agnostic IDF-Weighted Page BM25 & High-IDF Snippet Anchoring (`baa0301`, BM25 rev 4):**
   - Verified on 19 local FinanceBench questions (compact 2,000-token budget): DEV topical **9/9 R@5 (`MRR@5 0.5463`)**; DEV raw `1/9 -> 2/9` R@5; blind held-out (10 unseen) raw `1/10 -> 2/10` R@5 (`MRR@5 0.0333 -> 0.0700`). See [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md).
   - Full suite verified: `npm test` (113 pass, 0 fail, 15 skipped), `npm run test:local-pdfs`, `node scripts/test-local-pdfs.mjs corrective`, `npm run check`, `npm run docs:check`, `npm run fixtures:verify`, `npm run evaluation:verify`, `npm run license:check`.

## Completed Experimental Gate (Ready for Next Session Implementation)

4. **Priority A — 40-Page Stratified OmniDocBench + 15-Page olmOCR OCR Evaluation (Gate PASSED):**
   - Staged pinned `rapidocr==3.10.0` + `onnxruntime==1.32.0` (`306.3 MiB` isolated venv; `31.75 MB` bundled offline Apache-2.0 PP-OCRv6 Small ONNX weights) in gitignored `artifacts/ocr-eval-v1/.venv`.
   - **OmniDocBench 40 pages (20 DEV + 20 blind held-out across 10 strata, distinct families, disjoint from prior 15 samples):**
     - **40 wins / 0 ties / 0 losses** for PP-OCRv6 Small over Tesseract 5.5 (`eng+chi_sim+chi_tra`).
     - DEV char similarity `45.5% -> 95.5%` (median `0.581 -> 0.978`); Blind held-out char similarity `59.8% -> 93.9%` (median `0.658 -> 0.965`).
     - Numeric fidelity: precision `78.2% -> 93.8%` on blind held-out, recall `58.3% -> 80.3%`, false numbers cut 3× (`107 -> 35`); `0 / 3,793` invalid bboxes.
     - Resource profile (1 CPU thread): cold init `1.4–2.3 s`, warm median `5.4–6.0 s/page` (`p90 ~15 s`), peak tree RSS `960 MiB` (vs. Tesseract `183–187 MiB`).
   - **olmOCR scanned check:** Scanned `long_tiny_text` jumped `21.1% (15/71) -> 83.1% (59/71, +62.0 pp)` with PP-OCRv6 + XY-Cut++; `old_scans` `7.1% -> 9.5%`.
   - Full results in [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md).
   - **Preserved unfinished provider draft:** `artifacts/ocr-eval-v1/provider-draft/rapidocr-worker.py` and `artifacts/ocr-eval-v1/provider-draft/ocr-rapidocr.mjs` (NOT yet wired into `src/`).

## Precise Next Actions for Resuming Agent

1. **Finish Priority A opt-in bounded RapidOCR provider integration:**
   - Review preserved drafts in `artifacts/ocr-eval-v1/provider-draft/` (`rapidocr-worker.py`, `ocr-rapidocr.mjs`), move into `src/extract/`, and wire `ocrEngine: 'tesseract' | 'rapidocr'` (default `'tesseract'`), `rapidocrPython`, and `ocrThreads` (`1..4`, default `2`) across `src/config/runtime.mjs`, `src/model/canonical.mjs` (distinct `extractionFingerprint` only when `ocrEngine !== 'tesseract'`), `src/runtime/subprocess.mjs`, `src/runtime/extract-worker.mjs`, `src/runtime/document-manager.mjs`, `src/extract/document.mjs` (deterministic `rapidOcrSession.close()` in `finally`), and `src/extract/page-processor.mjs` (full-page + image-region OCR dispatch + `ocr_uncertain_numbers` warning).
   - Note schema constraint already verified: `diagnostics.ocr` in `src/server/schemas.mjs` only allows `ocr_low_sample_count`, while `warnings` (`WarningSchema`) accepts `{ code: 'ocr_uncertain_numbers', message }`.
   - Add unit + mock-worker isolation/timeout/malformed-output tests + negative controls (blank, photo, vector-only must emit 0 hallucinated text) + gated real-RapidOCR integration test; test `ocrThreads=2` latency & peak RSS vs `1` thread; validate end-to-end on the 20 blind held-out OmniDocBench pages and `olmocr-scans-15.json`.
2. **Scanned table recovery & OmniDocBench unmatched tables (Priority C phase 2):**
   - Once opt-in RapidOCR runs end-to-end, evaluate combining RapidOCR line boxes with `ocr-tables.mjs` / borderless numeric table detection on scanned tables (note 608/665 OmniDocBench baseline tables had `has_pred=False`).
3. **Expanded head-to-head MCP retrieval benchmark (Priority D phase 2):**
   - Run `jztan/pdf-mcp==3.8.0` vs Decompiler (rev 33 / BM25 rev 4) vs `pypdf-bm25` across all 19 FinanceBench questions (`artifacts/financebench/dev-9.json` + `blind-heldout-10.json`), capturing latency, peak RAM, citation/bbox accuracy, and numerical fidelity.
4. **Full official benchmark decision gate:**
   - After opt-in RapidOCR lands and passes subset validation, run full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 comparisons.

## Active Local Artifacts (Gitignored)

- `artifacts/LOCAL-ENV.md`: Verified machine-local toolchain, venv, dataset, and competitor inventory (updated with `artifacts/ocr-eval-v1/.venv`).
- `artifacts/layout-eval-v1/`: Frozen olmOCR DEV/held-out manifests (`90 + 90` PDFs), ablation scripts, and rev 32 / rev 33 outputs (`prod-v33-dev`, `prod-v33-heldout`).
- `artifacts/financebench/`: `dev-9.json`, `blind-heldout-10.json`, 9 SEC filings, `eval_bm25_dev.mjs`, `verify_prod_bm25_v4.mjs`, `run_pypdf_19.mjs`.
- `artifacts/ocr-eval-v1/`: Isolated `.venv` (`rapidocr==3.10.0`, `onnxruntime==1.32.0`, `psutil`, `pillow`), `omni-dev-20.json`, `omni-heldout-20.json`, `olmocr-scans-15.json`, `render_pages.mjs`, `run_ocr_arms.py`, `score_omni_ocr.py`, `export_rapidocr_olmocr.mjs`, paired renders/predictions/scores, and preserved `provider-draft/` (`rapidocr-worker.py`, `ocr-rapidocr.mjs`).
