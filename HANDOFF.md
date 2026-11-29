# Handoff

**Last updated:** 2026-11-29 (Google Antigravity / Gemini 4 Neon — completed onboarding, shared infra, and Priority B layout/table/Markdown milestone)  
**Active branch:** `main`  
**Base commit before this session:** `8c5cc88570b26bc53e8086c1dd4ad8290a9b121f` (`Add compact citations to PDF search`)  
**Latest code commit:** `9149f218ad8a4a4bef00950d64dbea75de391a8e` (`Improve multicolumn layout with recursive XY-Cut++ and visual-chunk table guards`)  
**Working tree notes:** Five `schemas/*.json` files had pre-existing CRLF/LF-only git status entries (`git diff -w --stat` empty), plus untracked `test/fixtures/generated/desktop.ini`; left untouched per collaboration rules.

## Architecture Map

| Boundary | Key Files | Role |
| --- | --- | --- |
| Entry & MCP server | `src/index.mjs`, `src/server/create-server.mjs`, `src/server/schemas.mjs` | 7 stdio MCP tools, structured envelopes, resource URIs, `doctor` |
| Backends | `src/backend/hybrid-document-backend.mjs`, `mupdf-runtime.mjs`, `mupdf-page-data.mjs`, `pdfjs-backend.mjs` | Hybrid MuPDF + PDF.js text, geometry, struct tree, and rendering |
| Worker isolation & limits | `src/runtime/document-manager.mjs`, `extract-worker.mjs`, `render-worker.mjs`, `subprocess.mjs`, `parser-errors.mjs` | Isolated child extraction/rendering, deadlines, memory caps, sanitized codes |
| Routing & page processing | `src/extract/router.mjs`, `page-processor.mjs`, `document.mjs`, `headers-footers.mjs` | Page profiling, `filtered`/`native`/`ocr`/`visual_fallback` routing, boilerplate stripping |
| Layout & reading order | `src/extract/text.mjs` | Font-scaled line segmentation, recursive XY-Cut++ spatial segmentation, column-local paragraph merging, vertical CJK |
| Tables & vector regions | `src/extract/tables.mjs`, `vector-table.mjs`, `vector-regions.mjs`, `ocr-tables.mjs` | Tagged tables, visual-chunk spatial & right-aligned native tables, banded vector tables, scanned table recovery |
| Raster & OCR | `src/extract/ocr.mjs`, `ocr-deskew.mjs`, `ocr-spread.mjs`, `images.mjs` | Tesseract 5.5 TSV, quality/confidence gates, OSD rotation, deskew, spread split, resolution retries |
| Canonical model & Markdown | `src/model/canonical.mjs` (`EXTRACTION_REVISION = 32`), `geometry.mjs`, `src/markdown/export.mjs`, `serializer.mjs` (`MARKDOWN_SERIALIZER_REVISION = 3`) | Format 4 generation-bound records, citations, deterministic Markdown projection |
| Retrieval, budgets & cache | `src/search/bm25.mjs`, `semantic.mjs`, `src/runtime/budget.mjs`, `cursor.mjs`, `table-selection.mjs`, `src/cache/cache-manager.mjs` | NFKC BM25, optional semantic/RRF, signed v3 cursors, atomic generation cache |
| Security | `src/security/source.mjs` | Deny-by-default path roots, DNS-pinned HTTPS, preflight checks |

## What Was Just Completed (Verified)

1. **Shared multi-agent infrastructure:** Established `AGENTS.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`, updated `ROADMAP.md`, and gitignored `artifacts/LOCAL-ENV.md`.
2. **Priority B (Independent layout & false-table root-cause fix — shipped to production):**
   - Audited all 1,403 official olmOCR-Bench predictions (`4d342e4`) and found that **85% of `multi_column` pages (196/231)**, **61% of `long_tiny_text` pages (38/62)**, **61% of `headers_footers` (163/266)**, and **93% of `arxiv_math` (486/522)** were being swallowed by false-positive sparse native tables caused by clustering raw word-level PDF.js spans without intra-row chunking.
   - Inspected pinned OpenDataLoader `XYCutPlusPlusSorter.java` (`673378bc`) and `jztan/pdf-mcp==3.8.0` (`columns.py`, `text.py`, `tables.py`).
   - Built frozen 90-PDF dev (`9e9d9437...`, 447 tests) and 90-PDF blind held-out (`938b72ce...`, 421 tests) olmOCR subsets and ran a 5-arm controlled ablation on identical native spans & geometry.
   - Shipped validated production improvements across `src/extract/tables.mjs`, `src/extract/text.mjs`, `src/extract/page-processor.mjs`, `src/markdown/serializer.mjs` (fixing broken `&\#39;` double-escaping while preserving HTML/Markdown injection security), and `src/model/canonical.mjs` (`EXTRACTION_REVISION = 32`, `MARKDOWN_SERIALIZER_REVISION = 3`).
   - **Verified blind held-out results (90 unseen PDFs, 421 tests, official olmOCR evaluator):**
     - `multi_column`: **21.4% -> 57.9%** (+36.5 pp)
     - `long_tiny_text`: **16.5% -> 47.2%** (+30.7 pp)
     - `tables`: **38.5% -> 39.4%** (+0.9 pp)
     - `headers_footers`: 42.2% -> 31.2% (expected: single-page headers are no longer accidentally corrupted by fake table pipes)
     - Micro across the 4 splits: **27.3% -> 46.1%** (+18.8 pp); Macro: **29.7% -> 44.0%**.
   - **Verified development split (90 PDFs, 447 tests):** `multi_column` **15.2% -> 71.4%**, `long_tiny_text` **12.7% -> 53.9%**, `tables` **30.9% -> 34.5%**, Micro **23.7% -> 53.2%**.
   - Full details, manifest hashes, and ablation tables are in [docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md).
   - **Validation passed:** `npm test`, `npm run test:local-pdfs`, `node scripts/test-local-pdfs.mjs corrective` (including TSMC 94-page annual report page 3 TOC order + page 64 spread tables), `npm run check`, `npm run docs:check`, `npm run fixtures:verify`, `npm run evaluation:verify`.

## Prioritized Next Actions

1. **Priority C — Table reconstruction on nonempty pages (highest immediate native & OmniDocBench gap):**
   - `tables` on held-out olmOCR is still `39.4%` (`no_table_found: 36`, `cell_not_found: 15`, `table_relation_mismatch: 10`), and OmniDocBench nonempty pages missed 428/485 annotated table segments (TEDS 4.08%).
   - Inspect why native booktabs/horizontal-ruled academic tables (`no_table_found`) miss `detectTables` and `vector-table.mjs` (remember `vector-table.mjs` currently only fires on shaded row bands with `>= 7` vertical rules and `>= 32` numbers!). Generalizing MuPDF vector horizontal/vertical rule recovery (inspired by pdfplumber/jztan ruled + booktabs fallback, without copying dependencies) is a high-leverage native target.
   - Separately audit OmniDocBench's 428 unmatched table segments (recognition vs. `ocr-tables.mjs` detection vs. serialization).
2. **Priority A — Expanded modern local OCR evaluation (PP-OCRv6 Small vs. Tesseract 5.5 vs. production):**
   - Stage pinned RapidOCR + PP-OCRv6 Small ONNX weights in an isolated local venv (not currently persisted on disk; check `artifacts/LOCAL-ENV.md`).
   - Expand beyond the 8-dev / 7-heldout sample to a larger stratified subset (e.g., 32–50 pages across books, newspapers, academic, notes, historical, CJK/EN/mixed, plus non-native olmOCR `long_tiny_text` and `old_scans` pages).
   - Measure per-document distributions (not just sums dominated by one newspaper), numeric precision/false-number rate, cold/warm latency, peak process-tree RAM, and install footprint before designing any bounded experimental OCR provider.
3. **Priority D — Unbiased comparative MCP retrieval evaluation:**
   - Expand `scripts/benchmark-mcp-retrieval.mjs` on FinanceBench with frozen, independently authored / unbiased query reformulation (e.g., deterministic keyword/stopword extraction or fixed prompt without peeking at rankings) across 15–30 questions against `jztan/pdf-mcp==3.8.0` and `pypdf` BM25.
   - Also check whether extraction revision 32 (fewer false tables, cleaner paragraphs, fixed `&\#39;`) improved BM25 snippet/ranking quality on FinanceBench!
4. **Full benchmark re-run (defer until Priority C or Priority A also lands):**
   - Do not spend multi-hour benchmark time after every single milestone; wait until table recovery (Priority C) or OCR evaluation (Priority A) reaches a decision gate, then run full olmOCR-Bench / OmniDocBench v1.6.

## Active Local Artifacts (Gitignored)

- `artifacts/LOCAL-ENV.md`: Verified machine-local tool, venv, dataset, and competitor paths.
- `artifacts/layout-eval-v1/`: Frozen `dev-manifest.json` and `heldout-manifest.json`, `run_eval.mjs`, `replay_layout_arms.mjs`, `verify_prod_replay.mjs`, `score_eval.py`, and baseline/ablation outputs (`arm0-baseline-dev`, `arm0-baseline-heldout`, `ablation-dev-final`, `ablation-heldout-final`, `prod-dev`, `prod-heldout`).
