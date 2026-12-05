# Development Log

## 2026-12-05 — FinDVer numeric claims with supplied evidence (OpenAI Codex, GPT-6)

- Tested `runDeterministicVerification` at `be8d2890498ea04677b583593c153ebde645e0d9` on a frozen, report-distinct slice of the authors' `numeric` split, pinned at `e8bb237def4ce555a606a45edba22666e31df248`. On 24 claims the checker accepted 3/12 true and 9/12 false. The supplied-evidence setup bypassed PDF extraction, citation resolution and the remote reviewer.
- All nine false accepts were attributed to derived arithmetic. Public SEC filings independently confirmed the source values in four reviewed cases. An exploratory abstention on accepted derived claims prevented all false accepts in this slice, and reduced true acceptances to 1/12. Keep as a diagnostic pending a source-bound alternative and fresh validation. [Reproduction and results](docs/CLAIM-BINDING-EVALUATION.md#findver-given-evidence-diagnostic)

## 2026-12-04 — Scientific evidence localization and claim binding (OpenAI Codex, GPT-6)

- Measured production extraction and search at `75041d0103f7a9566986239f81ecddd78b8c1054` via actual MCP stdio. Froze development and disjoint 24-paper validation cases from SciEGQA `9bdca77`. A caption-linked PyMuPDF baseline passed geometric compact localization on 11/24 compared with 1/24 for Decompiler. Rendering at one common pixel ceiling and masking output origin for a separate six-case audit revealed that captions or nearby prose can support an answer while missing a reference region. [Protocol, results and commands](docs/SCIEGQA-LOCALIZATION.md)
- Replayed 20 independently source-checked claims against the repository's sample annual report with the offline verifier. It supported 1/9 true claims and incorrectly supported 2/11 others. Recognizing currency codes in table scale declarations fixed valid scale cases but raised false supports to 7/11. Rejected the scale-only change because it exposes unresolved metric/year/sign binding failures. [Fixture, claims and command](docs/CLAIM-BINDING-EVALUATION.md)
- Retained source keys, hashes, predictions, the rejected patch, and separately collected outreach candidates under ignored `artifacts/research-impact-2026-12-04/`. The studies give no evidence of external adoption and do not change runtime behavior.

Chronological record of substantive autonomous engineering sessions across agents. Every entry must identify the agent, model, commits, experiments, validation, rejected approaches, blockers, and recommended next action.

---

## 2026-11-29 (Prior Baseline Summary — OpenAI Codex)

- **Agent / Model:** OpenAI Codex (historical baseline reconstructed from git history and docs)
- **Commits:** `4d342e4` -> `8c5cc88` (`8c5cc88570b26bc53e8086c1dd4ad8290a9b121f`)
- **Objective:** Establish official olmOCR-Bench and OmniDocBench v1.6 extraction baselines, diagnose empty/nonempty failure modes, run initial OCR acceptance and PP-OCRv6 recognition probes, and run initial FinanceBench MCP retrieval pilot.
- **Verified Results:**
  - `4d342e4`: olmOCR-Bench 26.0% ± 0.9 pp (1,403 predictions, 128 empty, 6,237 failed checks); OmniDocBench v1.6 22.0118/100 (1,651 predictions, 456 empty, text 53.77%, reading-order 50.05%, formula CDM 8.19%, table TEDS 4.08%).
  - `5cee420`: Fixed native table inference dropping unassigned spans outside final column anchors.
  - `60f92a9` / `d95c073`: Paired Tesseract vs. PP-OCRv6 Small (RapidOCR/ONNX Runtime) on 8 dev + 7 held-out OmniDocBench pages; held-out edits fell 7,090 -> 1,574 (1,633 -> 1,349 excluding one newspaper); search replay spatially supported phrase hits improved 4/20 -> 15/20, numeric spatial hits stayed 0/4.
  - `aec6162` / `4de0c6b` / `8c5cc88`: FinanceBench 3-question pilot (1/3 recall@5 for Decompiler, jztan 3.8.0, pypdf BM25); fixed empty incremental xref preflight (`PDF_INVALID_XREF`); added opt-in compact search citations (36.8%–46.5% hit-array byte reduction).
- **Rejected Approaches:**
  - Paragraph-level Tesseract acceptance gate (improved coverage but introduced unverified/incorrect numbers; stricter numeric-confidence variant lacked sufficient validation samples).
  - Whole-page BM25 replacement for page search ranking (0/6 held-out recall@5, MRR 0.0784 -> 0.0840; insufficient justification).
- **Artifacts / Docs:** [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md), [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md), [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md).

---

## 2026-11-29 23:30 +08:00 — Priority B Layout, False-Table, and Markdown Escaping Milestone

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High)
- **Starting commit:** `8c5cc88570b26bc53e8086c1dd4ad8290a9b121f`
- **Resulting code commit:** `9149f218ad8a4a4bef00950d64dbea75de391a8e` (followed by shared handoff/log commit on `main`).
- **Objective:** Establish shared multi-agent collaboration files (`AGENTS.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`, updated `ROADMAP.md`), audit nonempty olmOCR-Bench extraction failures, review competitor layout implementations (OpenDataLoader `XYCutPlusPlusSorter`, `jztan/pdf-mcp`), prototype and benchmark an independent recursive XY-Cut++ layout and visual-chunk table detector on frozen dev and blind held-out splits, and integrate validated production improvements.
- **Files changed:**
  - Shared infra & docs: `AGENTS.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`, `ROADMAP.md`, `docs/LAYOUT-EXPERIMENTS.md`, `docs/ARCHITECTURE.md` (plus gitignored `artifacts/LOCAL-ENV.md`).
  - Production code: `src/extract/tables.mjs`, `src/extract/text.mjs`, `src/extract/page-processor.mjs`, `src/markdown/serializer.mjs`, `src/model/canonical.mjs` (`EXTRACTION_REVISION = 32`, `MARKDOWN_SERIALIZER_REVISION = 3`).
  - Tests: `test/extraction-correctness.test.mjs`, `test/markdown.test.mjs`.
- **Experiments and verified results:**
  - Full-archive audit of `4d342e4` olmOCR predictions showed 85% of `multi_column` (196/231), 61% of `long_tiny_text` (38/62), 61% of `headers_footers` (163/266), and 93% of `arxiv_math` (486/522) pages contained false-positive sparse native tables.
  - Controlled 5-arm ablation on identical PDF.js native spans across frozen 90-PDF dev (`9e9d9437...`, 447 tests) and 90-PDF blind held-out (`938b72ce...`, 421 tests) splits, scored with unmodified pinned olmOCR evaluator (`f7cfe4c2`):
    - Dev micro: `23.7%` (Arm 0 baseline) -> `30.9%` (Arm 1 tables-only) / `24.6%` (Arm 2b XY-Cut++ only) -> `47.7%` (Arm 2 tables+XY-Cut++) -> `53.2%` (Production with safe MD + drop-cap fix; `multi_column` `15.2% -> 71.4%`, `long_tiny_text` `12.7% -> 53.9%`, `tables` `30.9% -> 34.5%`).
    - Blind held-out micro: `27.3%` (Arm 0 baseline) -> `32.1%` (Arm 1) / `27.3%` (Arm 2b) -> `42.0%` (Arm 2) -> `46.1%` (Production; `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, `tables` `38.5% -> 39.4%`, `headers_footers` `42.2% -> 31.2%`).
  - Exact scripts & outputs preserved locally under `artifacts/layout-eval-v1/`.
- **Validation performed:**
  - `npm test` (all unit & integration tests, including 2 new layout/table tests and new Markdown escaping assertions).
  - `npm run test:local-pdfs` and `node scripts/test-local-pdfs.mjs corrective` (TSMC 94-page annual report, Medium Test One, Medium Test Two).
  - `npm run check`, `npm run docs:check`, `npm run fixtures:verify`, `npm run evaluation:verify`.
  - GitHub CLI (`gh auth status`, `gh repo view`, `gh run list`) and `git push --dry-run origin HEAD` verified.
- **Rejected approaches:**
  - Naive line-end dehyphenation (`-\n` -> joined word): rejected during DEV diagnostics because real compound words broken at line end (e.g., `serum-free\nmedium`) would be corrupted (`serumfreemedium`).
  - Single-page header/footer deletion to chase `headers_footers` `ABSENT` score: rejected because 1-page PDFs legitimately need top/bottom titles, dates, and page numbers for agent evidence.
  - Tightening `mergeAnchors` tolerance below `COL_X_TOLERANCE * 8`: broke drifting-anchor unassigned-span preservation test (`extraction-correctness.test.mjs`); retaining `COL_X_TOLERANCE * 8` after intra-row chunking preserved both unassigned-span guarantees and held-out table accuracy.
- **Remaining blockers / open items:**
  - RapidOCR / PP-OCRv6 Small ONNX weights are not currently persisted on disk for Priority A expansion.
  - Native table recall on booktabs/horizontal-ruled tables (`tables` 39.4% held-out) and OmniDocBench scanned table matching (428/485 unmatched) remain major open gaps.
  - Full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench re-runs deferred until Priority C or Priority A lands.
- **Recommended next action:** Investigate Priority C (ruled/booktabs native table recovery + OmniDocBench unmatched table root-cause audit) or stage pinned RapidOCR/PP-OCRv6 weights for Priority A expanded multi-document OCR evaluation with latency and peak-RAM profiling.

---

## 2026-11-30 00:38 +08:00 — Priority C Generalized Vector Lattice & Booktabs Table Engine

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High)
- **Starting commit:** `af43721` (`Regenerate schemas for extraction revision 32`, Windows CI `46282811993` green)
- **Objective:** Audit native `tables` misses on DEV olmOCR-Bench and OmniDocBench, prototype and validate a generalized two-tier vector table reconstruction engine (ruled lattices + horizontal-ruled booktabs) on frozen DEV and blind held-out splits, and integrate it cleanly into production without regressing banded financial tables, negative controls, or performance.
- **Files changed:**
  - Production code: `src/backend/mupdf-page-data.mjs` (`withMupdfPageVectors`), `src/backend/hybrid-document-backend.mjs`, `src/extract/vector-lattice-tables.mjs` (new), `src/extract/vector-table.mjs`, `src/extract/page-processor.mjs`, `src/model/canonical.mjs` (`EXTRACTION_REVISION = 33`).
  - Schemas: `schemas/pdf_document_info.output.schema.json`, `schemas/result-envelope.schema.json` (regenerated via `npm run schemas:generate`).
  - Tests: `test/extraction-correctness.test.mjs` (added 2 unit test suites covering lattice spans, packed-span word splitting, empty-gutter pruning, booktabs headers, and newspaper prose-grid negative controls).
  - Docs & shared infra: `docs/TABLE-EXPERIMENTS.md` (new), `docs/ARCHITECTURE.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`.
- **Experiments and verified results:**
  - Audited 20 DEV `tables` PDFs via MuPDF `toStructuredText('vectors')`: 15/18 native-text table pages had explicit vector rules (7 full H+V lattices, 8 horizontal-ruled/booktabs), only 3 purely borderless. Audited OmniDocBench archived baseline: 608/665 ground-truth table segments had `has_pred=False`.
  - Prototype (`artifacts/layout-eval-v1/experimental-vector-tables.mjs` v3) + one-shot blind held-out validation (`replay_vector_tables.mjs`, 2.56s for 90 PDFs): DEV `tables` `34.5% -> 65.5%` (72/110), blind held-out `tables` `39.4% -> 52.9%` (55/104).
  - **Verified end-to-end production evaluation (`run_eval.mjs`, full `DocumentManager` -> isolated worker -> `getPages` Markdown, official olmOCR evaluator `f7cfe4c2`):**
    - DEV (90 PDFs, 447 tests): `tables` `34.5% -> 64.5%` (71/110, +30.0 pp vs rev 32; +33.6 pp vs `4d342e4`), `multi_column` `70.5%`, `long_tiny_text` `53.9%`, `headers_footers` `51.7%`; Micro `53.2% -> 60.4%` (270/447); Macro `52.9% -> 60.2%`.
    - Blind held-out (90 unseen PDFs, 421 tests): `tables` `39.4% -> 52.9%` (55/104, +13.5 pp vs rev 32; +14.4 pp vs `4d342e4`), `multi_column` `57.1%`, `long_tiny_text` `47.2% -> 49.6%` (+2.4 pp), `headers_footers` `31.2%`; Micro `46.1% -> 49.9%` (210/421, +22.6 pp vs `4d342e4`); Macro `44.0% -> 47.7%`.
- **Validation performed:**
  - `npm run schemas:generate`
  - `npm test` (111 pass, 0 fail, 15 skipped — all existing + new vector table tests green)
  - `npm run test:local-pdfs` & `node scripts/test-local-pdfs.mjs corrective` (`Heavy Test One.pdf` 94pp in 9.7s, `Medium Test One.pdf` 16pp, `Medium Test Two.pdf` 30pp, all corrective assertions green)
  - `npm run check`, `npm run docs:check`, `npm run fixtures:verify`, `npm run evaluation:verify`, `npm run license:check`.
- **Rejected approaches / bugs caught during DEV iteration:**
  - Running `extractVectorTables` ahead of `recoverVectorTable` (`readBands`) on shaded-band financial tables: avoided by preserving `readBands` first when `mayHaveRowBands` is true.
  - Overlapping `±1.5 pt` cell span assignment: caused duplicate text in neighboring cells; replaced by exclusive centroid/nearest-cell assignment + lazy exact-NFC MuPDF word splitting for packed multi-column spans.
  - Unrestricted digit regex in `looksLikeProseGrid`: misclassified 500-char newspaper articles mentioning years (`2018`) or amounts (`£4.2bn`) as numeric data cells; fixed by restricting `isNumericCell` to `<= 32` chars and adding article-length (`>= 180` chars) and wrapped-prose continuation guards.
- **Remaining blockers / open items:**
  - Scanned/raster tables (especially OmniDocBench's 608/665 missing table predictions and 456/1,651 empty pages) are still gated by OCR quality and `ocr-tables.mjs`.
  - RapidOCR / PP-OCRv6 Small ONNX weights are not yet staged locally for expanded Priority A evaluation.
- **Recommended next action:** Investigate Priority A (audit OmniDocBench empty pages & unmatched tables + stage pinned RapidOCR/PP-OCRv6 Small in an isolated local venv for expanded multi-document OCR evaluation) and Priority D (unbiased expanded FinanceBench MCP retrieval benchmark measuring revision 33 impact vs `jztan/pdf-mcp`).

---

## 2026-11-30 00:58 +08:00 — Priority D IDF-Weighted Page BM25 & High-IDF Snippet Anchoring (`BM25_SEARCH_REVISION = 4`)

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High)
- **Starting commit:** `310d6ad` (`Add generalized vector lattice and booktabs table reconstruction (rev 33)`, Windows CI `46285263085` green)
- **Objective:** Audit `src/search/bm25.mjs` ranking and snippet bugs on FinanceBench, evaluate across all 19 local FinanceBench questions (9 DEV + 10 previously unseen blind held-out) plus 9 topical queries, and integrate a clean, language-agnostic retrieval improvement with zero topical regression.
- **Files changed:**
  - Production code: `src/search/bm25.mjs` (`BM25_SEARCH_REVISION = 4`; persisted `BM25_INDEX_VERSION = 4` unchanged).
  - Tests: `test/search-bm25.test.mjs` (added 2 tests for IDF-weighted page ranking over stopwords and high-IDF snippet anchoring).
  - Docs & shared infra: `docs/MCP-RETRIEVAL-EVALUATION.md`, `docs/ARCHITECTURE.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`.
- **Experiments and verified results:**
  - Frozen manifests under `artifacts/financebench/`: `dev-9.json` (`f03d8ece...`) and `blind-heldout-10.json` (`f1dae553...`).
  - Replaced unweighted `b.terms.size - a.terms.size` with page-IDF-weighted distinct-term coverage + soft page BM25 (`k1=0.4, b=0.3`) + best-element BM25 (`idfCoverage * 2.0 + 0.5 * softPageBm25 + 0.35 * bestMatch.score`), preserving exact phrase occurrence priority first, and replaced earliest-token `Math.min` snippet anchoring with highest-page-IDF matched token anchoring.
  - Verified end-to-end `DocumentManager.search` (compact citations, 2,000-token / 12,000-byte budget):
    - DEV (9) topical queries: **R@1 3/9, R@3 6/9, R@5 9/9 (100%), MRR@5 0.5463**, 9/9 fit inside 2k budget.
    - DEV (9) raw questions: baseline `R@5 1/9 (MRR@5 0.1111)` -> **`R@5 2/9 (MRR@5 0.1333)`** (ties `pypdf-bm25`).
    - Blind held-out (10) raw questions: baseline `R@5 1/10 (MRR@5 0.0333)` -> **`R@5 2/10 (MRR@5 0.0700)`** (`pypdf-bm25`: `R@5 4/10, MRR@5 0.1150`).
  - Speed verification of rev 33 across 1,522 real SEC filing pages (`PEPSICO_2021_10K` 549pp in 6.67s, `JPMORGAN_2023Q2_10Q` 217pp in 7.06s, `CORNING_2022_10K` 159pp in 6.45s).
- **Rejected approaches:**
  - Pure high-`k1` (`k1=1.2, b=0.75`) page BM25 with conservative English plural/singular stemming (`lightStem`): boosted raw blind held-out (`R@5 4/10, MRR@5 0.2250`), but caused topical query regressions on DEV (`9/9 -> 7/9`, dropping AMD `"products and services"` and PepsiCo `"capital expenditures cash flows"` out of top 5 due to high-TF prose repetition and inflected token interference). Rejected in favor of pure language-agnostic exact-token IDF coverage.
- **Validation performed:** `npm test`, `npm run check`, `npm run docs:check`, `npm run schemas:generate`.
- **Recommended next action:** Execute Priority A — stage pinned RapidOCR + PP-OCRv6 Small ONNX in a gitignored local venv, run a 40-page frozen stratified evaluation (OmniDocBench EN/ZH/Mixed/all sources + non-native olmOCR) with full latency, peak process-tree RSS, per-document distributions, and numeric precision profiling, and evaluate bounded opt-in experimental local OCR provider integration.

---

## 2026-11-30 01:20 +08:00 — Priority A 40-Page Stratified OCR Evaluation & Session Pause Checkpoint

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High)
- **Starting commit:** `baa0301` (`Improve page BM25 ranking with IDF coverage and high-IDF snippet anchoring (rev 4)`, Windows CI `46287096605` and compatibility `46287096686` both green)
- **Objective:** Stage pinned `rapidocr==3.10.0` + `onnxruntime==1.32.0` offline in an isolated local venv, run a 40-page stratified OmniDocBench evaluation (20 DEV + 20 blind held-out across 10 strata) plus 15-page scanned olmOCR evaluation with full per-document, numeric, bbox, latency, and peak process-tree RSS profiling, and conclude cleanly at a safe session checkpoint.
- **Files changed:**
  - Docs & shared infra: `docs/OCR-EXPERIMENTS.md`, `ROADMAP.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md` (plus gitignored `artifacts/LOCAL-ENV.md` and `artifacts/ocr-eval-v1/`).
  - Production `src/`: unchanged since `baa0301` (unfinished RapidOCR provider draft safely preserved under gitignored `artifacts/ocr-eval-v1/provider-draft/`).
- **Experiments and verified results:**
  - Verified all three Apache-2.0 PP-OCRv6 Small ONNX models (`PP-OCRv6_det_small.onnx`, `PP-OCRv6_rec_small.onnx`, `ch_ppocr_mobile_v2.0_cls_mobile.onnx`, `31,749,509` bytes) are bundled 100% offline inside `rapidocr==3.10.0` (isolated venv footprint `306.3 MiB`).
  - **OmniDocBench DEV (`omni-dev-20.json`, SHA-256 `58d0ce2a...`, 20 pages, 10 strata):**
    - Tesseract 5.5 (`eng+chi_sim+chi_tra`): micro char sim `45.47%` (`14,256/26,142` edits), median `0.581` [0.315, 0.767], numbers `206/262` (`P=78.6%`, `R=40.9%`, `56` false), p50 `2,306 ms`, peak tree RSS `182.9 MiB`.
    - PP-OCRv6 Small (1 CPU thread): micro char sim **`95.54%`** (`1,165/26,142` edits), median **`0.978`** [0.915, 1.000], numbers **`436/465`** (`P=93.8%`, `R=86.5%`, `29` false), `0/1,893` invalid boxes, init `2,258 ms`, p50 `5,374 ms` (`p90 15,976 ms`), peak tree RSS `960.0 MiB`.
    - Per-page win/tie/loss: **20 / 0 / 0**.
  - **OmniDocBench Blind Held-Out (`omni-heldout-20.json`, SHA-256 `0691b9ba...`, 20 unseen pages, 10 strata):**
    - Tesseract 5.5: micro char sim `59.76%` (`11,585/28,787` edits), median `0.658` [0.433, 0.766], numbers `385/492` (`P=78.2%`, `R=58.3%`, `107` false), p50 `2,786 ms`, peak tree RSS `186.6 MiB`.
    - PP-OCRv6 Small (1 CPU thread): micro char sim **`93.85%`** (`1,771/28,787` edits), median **`0.965`** [0.923, 0.997], numbers **`530/565`** (`P=93.8%`, `R=80.3%`, `35` false), `0/1,900` invalid boxes, init `1,423 ms`, p50 `5,986 ms` (`p90 14,666 ms`), peak tree RSS `960.1 MiB`.
    - Per-page win/tie/loss: **20 / 0 / 0** (**40 / 0 / 0 combined**).
  - **Official olmOCR scanned check (`olmocr-scans-15.json`, SHA-256 `74a79412...`):**
    - Scanned `long_tiny_text`: Production rev 33 (Tesseract) `21.1% (15/71)` -> RapidOCR PP-OCRv6 + XY-Cut++ **`83.1% (59/71, +62.0 pp)`**.
    - `old_scans`: Production rev 33 `7.1% (3/42)` -> RapidOCR PP-OCRv6 + XY-Cut++ **`9.5% (4/42)`**.
- **Preserved unfinished work:** Draft offline worker & provider (`artifacts/ocr-eval-v1/provider-draft/rapidocr-worker.py` and `ocr-rapidocr.mjs`) preserved cleanly outside `src/` before pausing session.
- **Validation performed:** `npm run check`, `npm run docs:check`, verified clean `git status` and CI green on `baa0301`.
- **Recommended next action:** Wire the preserved bounded opt-in RapidOCR provider (`ocrEngine: 'tesseract' | 'rapidocr'`, default `'tesseract'`) into `src/`, validate negative controls, resource limits (`ocrThreads=2`), unit/integration tests, and end-to-end blind held-out OmniDocBench + scanned olmOCR results.

---

## 2026-11-30 16:56 +08:00 — Bounded Hardening Audit: Vector Table Caps, OCR Skip/Memory Fixes, and FinanceBench Deficit Diagnosis (`EXTRACTION_REVISION = 34`)

- **Agent / Model:** Google Antigravity (started on Claude Opus 5.5 Medium, completed on Gemini 4 Neon High; UI quota percentages are not exposed to the agent runtime)
- **Starting commit:** `ca47069` (`Document Priority A 40-page OCR evaluation and update shared session handoff`)
- **Objective:** Execute a bounded hardening audit covering (1) worst-case bounds and text-preservation in vector lattice/booktabs reconstruction, (2) exact test-skip audit (`npm test` + `npm run test:ocr`) and reproduction of the historical OmniDocBench `subprocess_memory_limit` page, and (3) per-stage failure classification of all 15 misses on the 19 raw FinanceBench questions.
- **Files changed:**
  - Production code: `src/backend/mupdf-page-data.mjs`, `src/extract/vector-lattice-tables.mjs`, `src/extract/vector-table.mjs`, `src/extract/ocr.mjs`, `src/extract/page-processor.mjs`, `src/model/canonical.mjs` (`EXTRACTION_REVISION = 34`).
  - Schemas: `schemas/pdf_document_info.output.schema.json`, `schemas/result-envelope.schema.json` (regenerated via `npm run schemas:generate`).
  - Tests: `test/extraction-correctness.test.mjs` (added dense-vector, stroked-rect amplification, oversized expanded-row lattice/booktabs, and text-preservation invariant tests).
  - Docs & shared infra: `docs/TABLE-EXPERIMENTS.md`, `docs/MCP-RETRIEVAL-EVALUATION.md`, `docs/ARCHITECTURE.md`, `HANDOFF.md`, `DEVELOPMENT-LOG.md`, `ROADMAP.md`.
- **Audit findings & verified fixes:**
  1. **Vector lattice & booktabs bounds (`vector-lattice-tables.mjs`, `mupdf-page-data.mjs`):**
     - Found 7 concrete hazards: silent partial-vector truncation on >4,096 vectors, unbounded post-expansion `nRows`/`nRows*nCols`, `O(items × cells)` linear scan in lattice assignment, unbounded `nBins` on extreme spans, `O(R²)` `groupVisualRows`, unindexed `wordsCache.filter`, and potential span drops when `insideItems` included out-of-cell spans.
     - Added abort-early fail-soft sentinels in `withMupdfPageVectors`, exported explicit `VECTOR_TABLE_LIMITS`, `O(log(R+C))` `cellGrid[r][c]` indexing, `O(1)` visual row grouping, Y-sorted binary search in `expandPackedSpans`, clamped projection bins, and exact `assignedSources` text preservation.
     - Verified 600×25 (`15,000`-cell) tall expanded grid stress case dropped from `626.7 ms` to `13.9 ms` (`45×` faster) while failing soft with 100% text preserved; verified max real vector count across all 90 DEV olmOCR PDFs is `974`.
  2. **Test skip audit & OmniDocBench memory failure (`ocr.mjs`, `page-processor.mjs`):**
     - Verified all 15 skips in ordinary `npm test` are intentional gates (13 `PDF_DECOMPILER_TEST_OCR=1` tests + 2 Windows permission/symlink skips).
     - Running `PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr` caught a real masked regression in `OCR splits a scanned financial spread and cites the exact reported amounts` (TSMC page 64): rev 32 XY-Cut++ sliced purely numeric right-hand table columns into bare-number lines when `parseTsv` detected a wide whitespace gutter, failing `ocrTextLooksGood` on `--psm 3` and triggering a garbled `--psm 6` fallback. Requiring alphabetic prose (`>= 2` non-numeric letter tokens) on the right side of wide OCR gutters restored **22/22 pass (0 skipped)**.
     - Reproduced the single OmniDocBench baseline `subprocess_memory_limit` failure (`jiaocaineedrop_jiaocai_needrop_en_3222.pdf`, `3.60 MiB`, bounds `7,606.5 × 10,756.5 pt`): `page-processor.mjs` rendered an 81.8-megapixel `scale = 1` canvas (>2 GiB RGBA copies) immediately before downscaling to `1,400 px`. Capping initial render scale on oversized-coordinate pages (`baseDim > initialRenderDim`) fixed it cleanly (`5.56 s`, `extractionMode: 'ocr'`, `8` elements, `0` warnings) under the unchanged 2 GiB worker memory cap.
  3. **FinanceBench 19-question deficit diagnosis (`docs/MCP-RETRIEVAL-EVALUATION.md`):**
     - Classified all 15 misses on the 19 raw questions: `0/15` missing extracted text (`99%–100%` unigram coverage on target pages), `0/15` 2,000-token truncation (`19/19` fit budget), `3/15` page-ranking formula (`00995`, `01198`, `01279` — exact 3 cases where `pypdf` BM25 beat `v4`), `1/15` page-vs-block dilution (`01346`, `elem=4`), `11/15` lexical vocabulary / `FYxx` gaps (missed by both Decompiler and `pypdf`).
- **Rejected approaches:**
  - Raising BM25 TF weight (`k1 = 1.2, b = 0.75`) to chase the 1 DEV formula miss (`00995`): rejected because DEV analysis already showed it regresses DEV topical precision (`9/9 -> 7/9`), and blind held-out cases (`01198`, `01279`) must not be tuned against.
- **Validation performed:** `npm run schemas:generate`, `npm run check`, `npm run docs:check`, `npm test`, `PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr`, `npm run test:local-pdfs`, `node scripts/test-local-pdfs.mjs corrective`, `npm run fixtures:verify`, `npm run evaluation:verify`, `npm run license:check`.
- **Recommended next action:** Resume Priority A opt-in bounded RapidOCR provider integration (`artifacts/ocr-eval-v1/provider-draft/` -> `src/extract/`), followed by Priority C scanned table recovery and Priority D expanded head-to-head stdio MCP comparison.

## 2026-11-30 — Independent Full olmOCR Retest, Paired Latency Audit, Opt-In RapidOCR Integration & Raster-Ruled Scanned Tables (`EXTRACTION_REVISION = 35`)

- **Agent / Model:** Google Antigravity (`Gemini 4 Neon`)
- **Starting State:** `main` at `f2653b9` (`EXTRACTION_REVISION = 34`, Windows CI & compatibility green).
- **1. Recorded Independent Full 1,403-Page olmOCR-Bench Retest (`ca47069`, rev 33) & Controlled Paired Latency Profile:**
  - Documented the verified full olmOCR-Bench retest of `ca47069` (rev 33, retaining original baseline benchmark config with default Tesseract `eng`) in `docs/EXTRACTION-BASELINE.md` and `ROADMAP.md`: overall `26.0% ± 0.9 pp -> 38.5% ± 1.0 pp` (`+12.5 pp`), `multi_column` `14.3% -> 54.8%`, `long_tiny_text` `12.7% -> 52.3%`, `tables` `29.7% -> 54.9%`, `headers_footers` `42.2% -> 35.1%`, `old_scans` `17.9%`, `arxiv_math` `0.5%`, `old_scans_math` `0.0%`; empty `128 -> 102`, failed checks `6,237 -> 5,468`, parser errors `0`, peak tree RSS `1,219.8 MB -> 1,137.7 MB`, summed time `1,528.66 s -> 2,051.37 s`, median latency `413.73 ms -> 737.42 ms`, clearly preserving the distinction between rev 33 (`ca47069`), rev 34 (`f2653b9`), and rev 35.
  - Executed a same-machine sequential paired worktree profile (`artifacts/perf-audit/compare_revisions.mjs`) across `4d342e4` (rev 30), `ca47069` (rev 33), and `f2653b9` (rev 34) on 30 representative olmOCR pages: end-to-end `runExtractionSubprocess` latency was `549.1 ms -> 558.8 ms -> 547.8 ms` median (`25.34 s -> 25.72 s -> 25.35 s` total), and pure in-process `extractPageContent` increased only `~10–21 ms/page` (`54.1 ms -> 76.1 ms -> 75.2 ms` median, with cold Windows subprocess import accounting for `~481 ms`). Concluded the cross-run median jump was host/process-spawn scheduling variance; introduced no accuracy- or isolation-weakening shortcuts.
- **2. Shipped Bounded Opt-In Local RapidOCR Provider (`ocrEngine: 'rapidocr'`, default `'tesseract'`):**
  - Promoted and hardened `src/extract/rapidocr-worker.py` and `src/extract/ocr-rapidocr.mjs` and wired `ocrEngine`, `rapidocrPython`, and `ocrThreads` (`1..4`, default `2`) through `src/config/runtime.mjs`, `src/index.mjs` (CLI flags + path-safe `doctor` check), `src/model/canonical.mjs` (isolated cache generation fingerprint only when `ocrPolicy !== 'off' && ocrEngine !== 'tesseract'`), `src/runtime/subprocess.mjs`, `src/runtime/extract-worker.mjs`, `src/runtime/document-manager.mjs`, `src/extract/document.mjs` (lazy per-run session with deterministic `finally` cleanup), and `src/extract/page-processor.mjs` (full-page and image-region OCR).
  - Live end-to-end validation caught and fixed three real integration bugs: (a) missing `textSource: 'ocr'` on image-region RapidOCR blocks, (b) Windows `python -I` ignoring `PYTHONIOENCODING` and raising `UnicodeEncodeError` on CJK/math stdout (fixed permanently via `ensure_ascii=True` + `reconfigure(encoding="utf-8")`), and (c) Tesseract's 3-letter prose ratio rejecting high-confidence formula/exam pages (added strict high-confidence structured/math fallback with `meanConf >= 0.82`, `alnumRatio >= 0.35`, `repeatedRatio <= 0.30`).
  - Untruncated production `DocumentManager` validation (`ocrThreads: 2`, 24% faster than `ocrThreads: 1` at `6,055 ms` vs `7,945 ms`): **55/55** scanned pages OCR-accepted (`0` empty, `0` invalid boxes), **0** hallucinations across all 4 negative controls (`blank.pdf`, `raster-photograph.pdf`, `vector-diagram.pdf`, `scan-unreadable.pdf`), **85.9% (61/71, `+64.8 pp` over Tesseract)** on scanned olmOCR `long_tiny_text`, and blind held-out `omni-heldout-20` full-page median similarity `0.546 -> 0.639` (numeric recall `0.644 -> 0.870`).
- **3. Shipped Generalized Raster-Ruled Scanned Table Reconstruction (`EXTRACTION_REVISION = 35`):**
  - Added bounded pure-JS `src/extract/raster-rules.mjs` (`RASTER_RULE_LIMITS`, `~34–58 ms` on 1,800px scans) detecting thin dark, medium-gray, and colored horizontal/vertical rules with 2 px speckle tolerance and dual-sided background-contrast guards against photos/banners.
  - Refined `src/extract/vector-lattice-tables.mjs` with wrapped multi-line cell subdivision guards and English/CJK prose-band separation, and wired `extractRapidOcrTables` (`src/extract/ocr-rapidocr.mjs`) and default Tesseract raster-rule fallback (`src/extract/ocr-tables.mjs`).
  - Evaluated on stratified OmniDocBench scanned-table splits (`artifacts/table-scan-eval/`): DEV-15 matched **13/16 (81.2%)** with **`0/10`** false positives on `neg-prose-10.json`. Rejected applying borderless `detectTables` directly to OCR lines (`7/10` false-positive prose pages). On blind unseen `heldout-tables-15.json` via production `DocumentManager`: default Tesseract matched **10/18 (55.6%, `0` spurious)** and opt-in RapidOCR matched **9/18 (50.0%, `0` spurious, `0/10` prose FPs)** with nearly 2× higher aligned grid similarity (`0.403` vs `0.215`) and higher numeric F1 (`0.474` vs `0.356`).
- **4. Verification & Documentation:**
  - Added `test/ocr-rapidocr.test.mjs` covering config/CLI/fingerprint isolation, bbox/column/confidence/warning invariants, mock-worker serialization/failure/timeout isolation, doctor path safety, raster-rule + scanned booktabs/dark-banner unit tests, and gated live RapidOCR end-to-end + negative-control tests.
  - Regenerated schemas (`EXTRACTION_REVISION = 35`), updated `docs/EXTRACTION-BASELINE.md`, `docs/ARCHITECTURE.md`, `docs/OCR-EXPERIMENTS.md`, `docs/TABLE-EXPERIMENTS.md`, `ROADMAP.md`, `HANDOFF.md`, and `DEVELOPMENT-LOG.md`.

## 2026-11-30 — Rev 35 Verification Blind-Spot Closure & Four-Arm Head-to-Head MCP Retrieval + Hybrid/Semantic Benchmark

- **Agent / Model:** Google Antigravity (`Gemini 4 Neon`)
- **Starting State:** `main` at `e0d797b` (`EXTRACTION_REVISION = 35`, Windows CI `46402001033` & compatibility `46402001063` green).
- **Part A — Rev 35 Verification Blind Spots Closed:**
  - **Native olmOCR non-regression (`artifacts/layout-eval-v1/prod-v35-heldout` vs `prod-v33-heldout`):** Replayed all 90 frozen held-out PDFs (421 official checks, default Tesseract `eng`) on `e0d797b`: `tables` `52.9% -> 53.8%` (`56/104`), `long_tiny_text` `49.6% -> 51.2%` (`65/127`), `multi_column` `57.1%` (`72/126`), `headers_footers` `31.2%` (`20/64`), overall micro `49.9% -> 50.6%` (`213/421`), macro `47.7% -> 48.4%` — zero native regressions.
  - **RapidOCR `ocrThreads: 2` combined Node+Python process-tree RSS & numeric precision (`artifacts/ocr-eval-v1/measure_rapidocr_rss_and_nums.py`, `prod-v35-heldout20-rss-report.json`):** Across 3,102 `psutil` 50 ms samples on `omni-heldout-20.json`, peak combined process-tree RSS was `1,124,003,840` bytes (`1,071.9 MiB`, private `1,075.3 MiB`; `918.5 MiB` extraction worker Node + Python subtree: worker Node `245.8 MiB`, Python `715.6 MiB`), leaving `976.1 MiB` headroom inside the unchanged 2,048 MiB worker memory cap. Full-page numeric accuracy against combined OmniDocBench text + HTML table GT (`1,562` GT numbers) reached **80.41% precision** (`780/970`, `190` false numbers, `49.94%` recall, F1 `0.6161`) vs Tesseract 5.5 raw **71.66% precision** (`483/674`, `191` false numbers, `30.92%` recall, F1 `0.4320`), with `20/20` OCR accepted, `0` empty pages, and `0` invalid boxes.
  - Updated `ROADMAP.md` (`Full Official Benchmark Decision Gate`), `docs/OCR-EXPERIMENTS.md`, and `docs/TABLE-EXPERIMENTS.md`.
- **Part B — Four-Arm Head-to-Head MCP Retrieval & Hybrid/Semantic Benchmark (`artifacts/financebench/h2h-v2/`):**
  - Constructed and froze a brand-new, unseen, disjoint 25-question FinanceBench split (`artifacts/financebench/unseen-25.json`, SHA-256 `47697663a3b5f181d0bdf66b66ac9bc71a20f1cf2474e3144de61785d8233bde`) across 21 disjoint SEC filings / 14 unseen issuers (`artifacts/financebench/pdfs-unseen/`, 40.2 MiB, audited in `unseen-25-audit.json`), alongside the explicitly labeled reused 19-question validation split (`reused-19.json`).
  - Staged and SHA-256-verified all 7 pinned files of `onnx-community/all-MiniLM-L6-v2-ONNX` (`artifacts/semantic-eval-v1/model/`) matching `src/search/semantic.mjs` `MODEL.files`, noting explicitly that `@huggingface/transformers@4.2.0` is an uninstalled optional peer dependency in default `npm ci` and running `decompiler-hybrid` via `DocumentManager`'s `embedder` hook + `createServer` MCP tool calls.
  - Evaluated all four arms (`decompiler-bm25`, `decompiler-hybrid`, `jztan/pdf-mcp==3.8.0`, `pypdf-bm25`) under both equal 2,000-token (8,000-byte) total wire budget and 2,000-token raw evidence-text budget with `psutil` RSS sampling and PyMuPDF bbox text-overlap verification:
    - On `unseen-25`: `decompiler-bm25` beat `jztan` on R@5 (`28.0%` vs `24.0%`), MRR@5 (`0.1647` vs `0.1613`), cold indexing (`78.0 s` vs `183.9 s`), warm search (`41.2 ms` vs `1,123.6 ms` med), wire size (`5,294 B` vs `6,836 B`), and verified bounding boxes (`120/120` valid, `107/120` text-overlapping vs `0`); `decompiler-hybrid` led all four arms in MRR@5 (`0.2000` wire / `0.2133` raw), R@3 (`28.0%` / `32.0%`), and supporting evidence in snippets (`40.0%` raw / `28.0%` wire), at `35.5 s` median cold FP32 embedding and `1,575.7 MiB` peak RSS; `pypdf-bm25` failed on AES-encrypted `ADOBE_2022_10K.pdf` (`1/25` error).
    - On `reused-19`: `decompiler-hybrid` (B2 raw) led in EvInSnip (`6/19 = 31.6%`) and doubled NumExact (`7/18 = 38.9%` vs `3/18` for all lexical arms), while `decompiler-bm25` led MCP speed (`45.0 s` cold / `13.2 ms` warm vs `jztan` `101.9 s` / `1,588.7 ms`) with `95/95` valid bboxes (`90/95` text-overlapping).
  - Kept `src/search/bm25.mjs` and `src/search/semantic.mjs` unchanged per the conditional fix rule; recorded complete tables and methodology in `docs/MCP-RETRIEVAL-EVALUATION.md`.

## 2026-11-30 — Worker-tree limits and bounded FP32 indexing

- **Agent / model** OpenAI Codex, GPT-6. Starting commit `b74fe2a8dbae4d915310449ec698530d3f5e6754`. Settled quota usage was unavailable.
- Ubuntu 26.04.1 Node 22.23.5 completed `Medium Test One.pdf` and then failed processing `Medium Test Two.pdf` at `readExtractionWorkerResult`'s missing/oversized result guard. The first run reported no worker signal, allocation error, or result-file size. Both files passed the same-job debug rerun, and `gh run rerun 46413651794 --failed` passed on attempt 2 at the original commit. Evidence cannot distinguish an address-space allocation failure from another abrupt exit. Left the limit and allocator flags intact. The initial Linux corpus step now records debug worker logs and extraction reports the exit signal in debug mode. [Compatibility run](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46413651794)
- Extraction and rendering share tree supervision. Windows samples `Win32_Process` parent links and working sets and invokes `taskkill /T /F` before falling back to root termination if the tool fails. Linux and macOS sample `ps` and kill the isolated process group. Linux `prlimit --as` still enforces address space per process. Summed working sets can count shared pages more than once, and asynchronous sampling can miss a brief peak or fail when OS process queries are unavailable. Windows tests verified exit of a live child and grandchild on both timeout and an aggregate-only violation. POSIX behavior is pending post-push CI at this checkpoint.
- Fixed three live RapidOCR `getPages` selectors to use `pages: [1]`. The Windows suite reported 123 passed and 15 skipped. Live `PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr` passed 22 tests and live `PDF_DECOMPILER_TEST_RAPIDOCR=1 node --test test/ocr-rapidocr.test.mjs` passed six tests.
- Kept FP32, model hashes, pooling, index representation, and ranking. Sequential batches cap model inputs at 32 elements. The pinned Transformers.js 4.2.0 Node loader also required a filesystem path for offline models. The previous `file:` URL failed with all seven files present and verified.
- Paired native FP32 profile with 128 frozen elements from DEV AMD (`batch-input.json` SHA-256 `7060bee2cf5ca89a0ff45d26a9804982d62669f0303ea997a9bfda58e9e30961`). Two alternating fresh processes per arm, preloaded model and warmup, `psutil` 25 ms working-set samples. Median indexing time was **5.19 s to 2.68 s**. Peak RSS was **5,124–5,125 MiB to 1,548–1,549 MiB**, or **4,972–4,975 MiB to 1,396–1,397 MiB** above the warm starting RSS. Post-GC managed heap grew **752–757 KB vs. 776–777 KB**, with the native allocator still retaining most sampled RSS until exit. The persistent index serialized to **1,118,043 bytes** in every run. Maximum component difference was zero and all three top-20 rankings matched in both pairs. Reproduce with `node artifacts/semantic-eval-v1/profile-batches.mjs stage`, then `node --expose-gc artifacts/semantic-eval-v1/profile-batches.mjs unbatched 1` and `batched 1` in separate processes. Raw paired results and the harness are in `artifacts/semantic-eval-v1/`.
- Pushed `9c214593293d3ae346a6ec52c401bd064dcbd409`. Both descendant tests ran and passed in Windows, Ubuntu and macOS Node 22/24 jobs. [Windows CI](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318391), [Compatibility](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318170)

## 2026-11-30 — Native semantic responses and disjoint retrieval validation

- **Agent / model** OpenAI Codex, GPT-6. Baseline `9c21459`, extraction revision 35 and BM25 revision 4. Settled quota usage was unavailable.
- The earlier four-arm benchmark used a Python embedding adapter for hybrid, incomplete frame accounting, and coarse numeric matching. Loaded all seven pinned model files with the actual optional Transformers.js package and verified the peer and pypdf AES dependencies. Reproduced native semantic and hybrid output-validation errors with an unrelated query, corrected the missing mandatory `matchedTerms` array, and verified both through actual stdio and an SDK regression test.
- DEV-only page fusion improved R@5 by one case but lost one R@3 case. Guarded table-row substitution changed one snippet without a numeric-overlap gain. Froze the page candidate before fresh validation and kept rankings unchanged in production after the candidate tied baseline hybrid at 1/5 recall under both budgets. The five-file holdout excluded a cross-dataset PDF alias before scoring and was remeasured on the exact remaining files.
- Reproduce from `artifacts/stage-retrieval-validation.py`, `artifacts/retrieval-validation/audit-disjoint.py`, then the local RapidOCR Python with `PDF_VALIDATION_DISJOINT=1` running `artifacts/retrieval-validation/profile-stdio.py <pinned-peer-site>`. `artifacts/retrieval-validation/score.py` uses the official benchmark kit's Python. The experimental arm requires `experimental-page-fusion.patch` applied to `9c21459` in a separate checkout. The patch SHA-256 is `c3988744283a597c8b0a6f1e63e09cf366925205cb9fb55a04405df8297e1ca6`. [Complete results and caveats](docs/MCP-RETRIEVAL-EVALUATION.md#native-fp32-stdio-follow-up)
- The semantic output fix is `5f7cebbc1425f54bea28c6ac41b897d5aa238d43`. Final local gates passed `npm run schemas:generate`, `npm run check`, `npm run docs:check`, `npm test` (124 passed, 15 skipped), live `npm run test:ocr` (22 passed), and live `test/ocr-rapidocr.test.mjs` (six passed). Generated schema content and extraction revision stayed unchanged.

## 2026-11-30 — 3.3.0 release candidate

- **Agent / model** OpenAI Codex, GPT-6. Started at `bdeedd7733b723f31970de4d2fd61ee1d41c597b`. Candidate SHA is recorded beside the local packages in `candidate-commit.txt`. Settled quota usage was unavailable.
- Updated the standalone official benchmark kit. It pins output and resume state by commit, suite and OCR configuration, retains empty and failed predictions, and records effective provider settings, dependencies and model SHA-256 hashes. Existing archives were byte-identical. Three existing olmOCR scans produced two Tesseract accepts and one empty visual fallback, and three RapidOCR accepts with zero fallbacks. A separate invalid-xref control produced an empty prediction and recorded `PDF_INVALID_XREF`. Smoke archives are distinct from official results. RapidOCR 3.10.0 used ONNX Runtime 1.32.0 CPU with two threads and local PP-OCRv6 Small models. The kit README records commands and smoke results.
- Set package and bundle metadata to 3.3.0, retained the npm private guard and published v3.2.0 install links, and corrected documentation drift. Extraction and retrieval logic stayed unchanged.
- Passed schema generation, repository and documentation checks, fixture verification (47), license review, npm audit (zero findings), default suite (124 passed, 15 skipped), evaluation verification, three local PDFs, the synthetic benchmark smoke, SBOM, package verification, and release verification. Live Tesseract passed 22 tests and live RapidOCR passed six. The local artifact directory contains the Windows x64 MCPB, npm tarball, SPDX SBOM and checksum-verified MuPDF 1.27.0 source archive. Logs are under `artifacts/rc-3.3.0-tests/`.
- Kept full scores, manual desktop compatibility and clean-machine bundle validation pending. Record the results and rebuild from the final release commit before requesting publication authorization. [Desktop checklist](docs/CLIENT-COMPATIBILITY.md#manual-windows-checks-for-the-330-candidate) · [Release procedure](docs/RELEASE.md)

---

## 2026-12-01 — Competitive Research, End-to-End Agent Workflow Evaluation, Targeted Fixes & Promotion Readiness (Milestones 1–4)

- **Agent / Model:** Google Antigravity (`Gemini 4 Neon`)
- **Starting State:** `main` at `0c816be` (`3.3.0` RC, `EXTRACTION_REVISION = 35`).
- **Milestone 1 — Competitive Landscape ([docs/COMPETITIVE-LANDSCAPE.md](docs/COMPETITIVE-LANDSCAPE.md)):**
  - Audited `jztan/pdf-mcp==3.8.0`, `@shuji-bonji/pdf-reader-mcp==0.23.0`, LiteParse MCP, `docling-mcp`, `opendataloader-pdf`, `markitdown-mcp`, and conventional shell/Python agent workflows against Decompiler's actual capabilities and tradeoffs.
- **Milestone 2 — Controlled 12-Task End-to-End Agent Evaluation (`artifacts/agent-workflow-eval-v1/`):**
  - Froze 12 completely unseen tasks (`T01`–`T12`, 13 PDFs, verified zero SHA-256/filename overlap with 38 prior PDFs and 77 prior split entries) covering single-doc 10-K calculations, 2-PDF comparisons, cold→warm repeated queries (`T06`→`T07`), hardware datasheet (`lm358.pdf`), 142-page legal rules (`civil-rules.pdf`), scientific tables (`attention-v7.pdf`), 708-page archival CR-only scan (`naca-1949.pdf`), and 0-text-layer pure-scan clinical table (`scihub_j.ejcts.2011.04.042.pdf_3.pdf`).
  - Ran 48 sequential runs (`decompiler-default`, `jztan-pdf-mcp`, `shuji-pdf-reader-mcp`, `conventional-shell`) using fixed `codex-cli 0.144.4` + `gpt-5.6-luna` (`reasoning=medium`), isolated `CODEX_HOME`, real measured API tokens, 50 ms combined process-tree RSS, and independent PyMuPDF quote + bbox verification (zero shell escapes in all MCP arms).
  - Baseline `decompiler-default` scored **9/12** human-audited (**8/12** strict auto) vs. `jztan` **12/12**, `conventional-shell` **12/12**, and `shuji` **11/12**, while consuming `5.52M` tokens and `142` MCP calls (`12` errors) — exposing four concrete root causes: CR-only `\r` `xref` rejection (`T11`), inline image `base64/4` token-budget downgrade (`T12`), 40× table `cells[]` bloat and un-clamped upper bounds (`T03/T05/T07/T10`), and verbose default retrieval guidance.
- **Milestone 3 — Surgical Fixes, Before/After Re-evaluation & Fresh Held-Out Validation:**
  - Fixed CR-only `\r` `xref` splitting in `src/security/source.mjs`; fixed `pdf_render_page` inline image token accounting + JPEG fallback in `src/server/create-server.mjs` and `src/runtime/document-manager.mjs`; added upper-bound clamping and compact `tableDetail` default on `pdf_get_element` in `src/runtime/table-selection.mjs`, `src/runtime/document-manager.mjs`, `src/server/schemas.mjs`, and `schemas/pdf_get_element.input.schema.json`; updated server instructions and tool descriptions in `src/server/create-server.mjs`; added unit tests in `test/parser-errors.test.mjs`, `test/table-selection.test.mjs`, `test/mcp-tools.test.mjs`, and `test/server-smoke.test.mjs`.
  - Paired re-run (`decompiler-v2` on `T01`–`T12`): **12/12** human-audited (**11/12** strict auto, fixing `T08`, `T11`, `T12`), **11/11** PyMuPDF-verified bboxes on native/archival PDFs, **-22.7%** total tokens (`5.52M → 4.26M`, **-28%** on 11 mutually opened PDFs), **-20.4%** MCP calls (`142 → 113`), and warm-cache `T06 → T07` **-37.9%** time (`91.9s → 57.1s`) and **-58.6%** RSS (`773.4 → 320.2 MiB`).
  - Fresh unseen held-out validation (`H01`–`H04`, 5 PDFs with zero overlap against `T01`–`T12` and 51 prior PDFs): `decompiler-v2` achieved **4/4** human-audited (**3/4** strict auto, including pure-scan `H03`), **4/4** PyMuPDF-verified bboxes, and **0** MCP tool errors across 39 calls (`1.23M` tokens vs. `jztan` `0.84M` and `conventional-shell` `0.51M`).
- **Milestone 4 — Demo, Docs & Promotion Readiness:**
  - Created [docs/AGENT-WORKFLOW-EVALUATION.md](docs/AGENT-WORKFLOW-EVALUATION.md), [docs/PROMOTION-READINESS.md](https://github.com/noobieisgod/pdf-decompiler-mcp/blob/v3.3.0/docs/PROMOTION-READINESS.md), and runnable offline stdio demo [examples/demo-verified-citations.mjs](examples/demo-verified-citations.mjs) (verified cold open `3,415 ms` → warm open `11 ms`, compact search `3,413 B`, compact table `3,323 B`, inline JPEG render `17,991 B`).
  - No packages, tags, or announcements published.
- **Recommended Next Action:** Close the remaining ~1.5× token gap vs. `jztan/pdf-mcp` by making `citationDetail: "compact"` default for `pdf_search` in the next schema revision and introducing optional short session-scoped handle aliases alongside full 64-hex references.

---

## 2026-12-01 — 3.3.0 Focused Release-Blocker Fixes, Self-Serve Demo & Evidence Alignment (`EXTRACTION_REVISION = 36`)

- **Agent / Model:** Google Antigravity (`Gemini 4 Neon`, High orchestrator + Medium executor)
- **Starting State:** `main` at `0c816be` with uncommitted Milestone 1–4 working tree (`EXTRACTION_REVISION = 35`).
- **Release Blockers Fixed:**
  1. **Amazon FY2019 10-K p.38 & multi-year financial table split (`EXTRACTION_REVISION = 36`):**
     - Root cause: SEC/Workiva zebra-striped tables draw per-column filled rectangles separated by 5–12 pt white spacer gaps (`> COL_MERGE_GAP = 3.0`), splitting multi-year statements across 5 of 6 audited 10-K filings.
     - Fix in `src/extract/vector-lattice-tables.mjs` + `src/model/canonical.mjs`: added `bridgeBooktabsSegmentedRules()` (`<= 15 pt` gaps), `bandLooksLikeNumericData()` + `collectDetachedHeaderRows()` for detached year/super-headers, and `hasUnconsumedAdjacentNumericColumns()` + `isSplitNumericLatticeShard()` partial-cut guards.
     - Verified unified aligned tables on `AMAZON_2019_10K.pdf` p.38 (`28×8`, `Net income | $ 3,033 | $ 10,073 | $ 11,588`) plus 6 unrelated 10-K filings (`AMAZON_2017_10K`, `COSTCO_2021_10K`, `CVSHEALTH_2022_10K`, `KRAFTHEINZ_2019_10K`, `LOCKHEEDMARTIN_2022_10K`, `COCACOLA_2022_10K`), added synthetic multi-year zebra + 24 pt two-table controls in `test/extraction-correctness.test.mjs`, and replayed the frozen 90-PDF native olmOCR held-out split (`artifacts/layout-eval-v1/prod-v36-heldout`, 421 checks) with **zero regressions** (`tables` `53.8% -> 54.8%`, `multi_column` `57.1%` unchanged, micro `50.6% -> 50.8%`).
  2. **`pdf_get_element` contract restoration:** Restored default `tableDetail = "full"` (`src/runtime/document-manager.mjs`) and strict bounds validation (`INVALID_TABLE_SELECTION`, `src/runtime/table-selection.mjs`) while preserving explicit `tableDetail: "compact"` opt-in (`src/server/schemas.mjs`, `schemas/pdf_get_element.input.schema.json`, `docs/TOOLS.md`).
  3. **`pdf_render_page` contract & budget accounting restoration:** Explicit `png`/`jpeg` requests are strictly honored (never silently converted); bounded JPEG fallback is permitted only for `format: "auto"`/omitted; `stabilizeResult()` applies one consistent token estimator (`non-image text bytes/4 + pixels/750`) to both inline admission and `budget.usage.estimatedTokens` while strictly enforcing full wire `responseBytes` (`src/server/create-server.mjs`, `src/runtime/document-manager.mjs`, verified on all 3 exact `raster-photograph.pdf` p.1 audit cases in `test/mcp-tools.test.mjs`).
- **Self-Serve Demo & Isolated Windows Install Verification:**
  - Created `examples/generate-sample-report.py` and generated original redistributable 24-page `evaluation/samples/sample-annual-report.pdf` (75,622 B; Northwind Instruments FY2024 Annual Report, p.6 segment trap `$44,900` in thousands vs. p.14 audited consolidated `Net income = $128.4M` in millions).
  - Updated `examples/demo-verified-citations.mjs`, captured `docs/assets/demo-crop-proof.png` (`549×454`), generated 31 s looping `docs/assets/demo-walkthrough.gif` (165,193 B), and embedded in `README.md`.
  - Built and verified `artifacts/package-verification-3.3.0-rc2` (`npm run package:verify`): `.tgz` (`519,311 B`, SHA-256 `146bf59b...`), `.mcpb` (`32,765,822 B`, SHA-256 `7edadc9a...`), `.spdx.json` (`5,140 B`).
  - Verified isolated Windows tarball install (`Node 24.14.1`): `npm install` `2.21 s`, `doctor` `0.29 s`, stdio `text.pdf` + `sample-annual-report.pdf` (`0.92 s`) + Amazon p.38 (`28×8` aligned) + NACA CR-only xref (`708` pp), and illustrative `codex-cli 0.144.4` run (`30.43 s`, 4 MCP calls, `$128.4 million` on p.14).
- **Evidence-Aligned Doc Corrections:**
  - Revised `docs/AGENT-WORKFLOW-EVALUATION.md` (marked exploratory; corrected earlier `12/12` / `16/16` summary to report `T07` CVS segment-revenue denominator error `$91,409M` vs `$322,467M`, `T06->T07` cache non-isolation, and sandbox caveat), `docs/COMPETITIVE-LANDSCAPE.md` (`jztan 3.8.0` PDFium + geometry/crop support), `docs/PROMOTION-READINESS.md`, and `docs/CLIENT-COMPATIBILITY.md` (manual desktop GUI & clean-machine MCPB explicitly pending).
- **Validation Gates:**
  - Passed `npm run schemas:generate`, `fixtures:verify` (47), `check`, `docs:check`, `license:check` (72), `evaluation:verify`, `test:local-pdfs`, `release:verify`, `package:verify`, `npm test` (126/126 sandboxed + 4/4 unsandboxed `platform-filesystem.test.mjs` = 127/127 effective, 16 intentional skips), live Tesseract (22/22), and live RapidOCR (6/6).
  - `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities**; `npm audit --audit-level=high`: **1 critical devDependency (`GHSA-ghv9-86vm-4v8m`)** on `cross-spawn 7.0.6` under `@anthropic-ai/mcpb`.
  - Full 1,403-page olmOCR-Bench RC archives on `0c816be`: Tesseract `38.6%` (`37.5–39.6`), RapidOCR `41.6%` (`40.7–42.6`). Final-SHA rerun decision returned to owner; nothing committed, pushed, tagged, or published.

## 2026-12-01 — RC2 narrow-gutter and SDK lockfile follow-up

- **Agent / model** OpenAI Codex, GPT-6 family. Base `0c816be`, with the existing uncommitted rev 36 candidate. Single executor, no commits or publication.
- At 12 pt the original bridge produced one four-column table. Removed the short-gap exception for independently wide right-hand rules while retaining the existing narrow-continuation allowance. The native test checks exact rows and cell boxes for independent gutters at 24, 12, 10 and 8 pt, plus the 10 pt segmented-table positive. The remaining width heuristic does not prove that narrow neighboring rules share a table.
- Bumped extraction to 37 and regenerated schemas. `node artifacts/rc2-amazon-stdio.mjs` confirmed the same 28×8 aligned table, table and page identity, and citation box on Amazon FY2019 physical p.38. The `Net income` cells for 2017/2018/2019 stayed `3,033`/`10,073`/`11,588` USD millions and the generation fingerprint changed. Repro evidence is in `artifacts/rc2-adjacent-before.txt` and `artifacts/rc2-amazon-{before,after}.json`.
- The prior audit attribution was incorrect. `npm ls cross-spawn --all` traces dev-only `cross-spawn` to `@modelcontextprotocol/client@2.4.0`. Serially changed only the version, tarball URL and integrity in the lockfile. `npm ci` installed 7.1.2. Full and `--omit=dev` audits each found zero vulnerabilities and the Windows stdio smoke passed. [Advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Upstream release](https://github.com/moxystudio/node-cross-spawn/releases/tag/v7.1.2)
- Native extraction tests passed 27/27, live Tesseract 22/22 (including ruled table and financial spread), and live RapidOCR 6/6 (including synthetic scanned booktabs/lattice and live scan/negative controls). The offline demo passed after `npm ci`, including the $128.4M result and inline crop. Sandboxed `npm test` reported 126 pass, 16 skip and one failure (Windows memory termination returned `timeout`); the focused run outside the sandbox passed four with one skip.
- Full native Windows `npm test` outside the sandbox passed (128 passed, 15 skipped). `npm run check`, `npm run docs:check` and `npm run test:local-pdfs` passed. The latter validated all three local PDFs and recorded the rejected OCR observation on Medium Test One page 16.
- Hold publication. Review the exact release SHA, rebuild and verify Windows packages, SBOM, checksums and MuPDF Corresponding Source, then record desktop and clean-machine MCPB evidence or retain preview status where appropriate. The full olmOCR scores apply to rev 35 only. Decide whether to rerun at the exact release SHA or keep claims scoped to rev 35. Targeted checks did not warrant the 90-page replay. Full OmniDocBench remains deferred.

## 2026-12-01 — RC narrow-page table follow-up

- **Agent / model** OpenAI Codex, GPT-6 family. One executor on `main`, base `0c816be` with the uncommitted rev 37 candidate.
- `node --test --test-name-pattern 'segmented zebra-shaded' test/extraction-correctness.test.mjs` reproduced one 4×4 table on the 420×595 pt page at the 12 pt gutter (`artifacts/rc-narrow-page/before.txt`). The old 120 pt bridge floor disagreed with the 92.4 pt standalone minimum there. Both paths now use `Math.max(80, pageW * 0.22)` and the bridge keeps its existing gap limit and span safeguards.
- `node --test --test-name-pattern 'segmented zebra-shaded|booktabs horizontal' test/extraction-correctness.test.mjs` passed both tests. The 108 and 116 pt right-hand A5 controls each returned two exact 4×2 tables with positive cell boxes confined to their own side. The 8–24 pt wide-page controls, genuine 10 pt segmented table, and prose negative also passed.
- Bumped extraction to 38 so old rev 37 generations cannot serve the superseded output. Ran `npm run schemas:generate` and `node artifacts/rc2-amazon-stdio.mjs`. The new receipt `artifacts/rc-narrow-page/amazon-rev38.json` matches `artifacts/rc2-amazon-after.json` for every row and citation field except the generation fingerprint. Page 38 still has one 28×8 table and FY2019 net income of 11,588 USD millions.
- With `PDF_DECOMPILER_TEST_OCR=1` and the Custom Made kit's `tessdata` as `TESSDATA_PREFIX`, `node --test --test-name-pattern 'ruled table cells|scanned financial spread|faint rules' test/ocr-integration.test.mjs` passed three. With `PDF_DECOMPILER_TEST_RAPIDOCR=1` and `PDF_DECOMPILER_RAPIDOCR_PYTHON` set to `artifacts/ocr-eval-v1/.venv/Scripts/python.exe`, `node --test --test-name-pattern 'reconstruct scanned booktabs|end-to-end RapidOCR' test/ocr-rapidocr.test.mjs` passed both, including live OCR. No selected test skipped.
- `npm run check` and `npm run docs:check` passed. Full suites, corpus replays, desktop tests, and exact-SHA package verification were outside this follow-up. Return for owner review with the release gates in [HANDOFF.md](HANDOFF.md).

## 2026-12-01 — Public repository cleanup

- **Agent / model** OpenAI Codex, GPT-6 family. Reviewed the 219 tracked paths on `0c2273b` and checked the launch draft's backlinks, CI and packaging references. Removed `docs/PROMOTION-READINESS.md` from the working tree, moved its reusable public PDF feedback prompt to [Support](SUPPORT.md#share-a-public-pdf-example), and repointed historical links to the copy at `v3.3.0`. Benchmark evidence and procedures remain in their existing files, with related evaluations linked from [Benchmarking](docs/BENCHMARKING.md).
- Put the offline demo and source crop first, removed duplicate reference material from the README in favor of the existing guides, and updated the Windows setup and Corresponding Source links to the published v3.3.0 assets. The demo output now identifies the segment result without assigning a misleading rank. Updated manual desktop instructions to use the published artifacts and kept desktop and clean-machine validation pending.
- Updated GitHub About and replaced 20 broad topics with seven focused topics. Verified the description and topics through GitHub, and checked HTTP 200 for the public tarball, Windows MCPB, and MuPDF source URLs. The offline demo returned the expected 128.4 million USD and the PNG source crop.

## 2026-12-02 — Promotion example verification

- **Agent / model** OpenAI Codex, GPT-6 family. Checked `4a0211f`, extraction rev 38, Windows Node 24.14.1. The offline demo passed. Posted one Reddit reply with the verified output contract.
- Rejected the issuer PDF as a public showcase example after `node artifacts/promotion-real-example/check-amazon.mjs` reproduced garbled table text on physical page 47. The Poppler render showed the correct $11,588 million and the SEC-derived local control still passed. Repro and source hash are in `artifacts/promotion-real-example/`. Handed the exact case to Antigravity via [HANDOFF.md](HANDOFF.md).

## 2026-12-02 — Published package and real-client promotion check

- **Agent / model** OpenAI Codex, GPT-6 family. Verified the live v3.3.0 tarball checksum, installed it in an isolated Windows prefix, and confirmed the actual README command shim through Codex app-server on Node 24.14.1. No package changes.
- `node artifacts/promotion-follow-up/check-codex.mjs <codex-exe> pdf-decompiler-mcp.cmd <public-report-pdf> 3.3.0` returned a cited Microsoft FY2024 Net income row and inline crop on page 56. Visual verification matched $88,136 million. Currency signs grouped inconsistently in the structured row, and the crop confirmed the separately extracted headers and scale. Exact source hash, commands and full result are recorded in `artifacts/promotion-follow-up/README.md`.
- Published one [r/mcp showcase](https://www.reddit.com/r/mcp/comments/1yax3oo/checking_the_year_and_units_in_a_real_10k_with/) and logged its launch baseline in `artifacts/promotion-sprint-1.md` for December 8. No additional email batch.

## 2026-12-03 — Full Codebase Audit, Market Research & v4.0 Strategic Plan Saved

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High)
- **Starting State:** Local `main` at `4a0211f` (`rev 38`, preserving unstaged Codex 2026-12-02 handoff/log entries); `origin/main` inspected at `a0311c5` (`Release v3.3.1`, `rev 39`).
- **Work Completed (Read-Only Audit + Plan Persistence Only):**
  - Audited all 51 modules in `src/` (plus `origin/main` `4b32a4b` rev 39 diff) and cataloged 14 prioritized bottlenecks and bugs (`B1`–`B14`) across Windows worker polling, cold render workers, cache I/O, dual PDF.js/MuPDF parsing, semantic embedder leaks, MCP token bloat, routing/layout/`headers_footers` regressions, table reconstruction, and OCR parity.
  - Conducted 2026 market & competitor research (`opendataloader-pdf`, `SylphxAI/anymd`, `run-llama/liteparse`, `jztan/pdf-mcp`, `yamadashy/pdfvision`, Patronus/Galileo/Vectara/Cleanlab/AWS Bedrock, TypeSafe AI `Jev`, Google `Gemini Decisions API`, and cold enterprise email vs. bottom-up/signal-led GTM).
  - Recorded owner-approved v4.0 strategic direction in [docs/V4-STRATEGIC-PLAN.md](docs/V4-STRATEGIC-PLAN.md): Apache-2.0 PDFium migration off MuPDF, `pdf-decompiler` npm prep, clean v4.0 MCP/CLI/Agent Skill surfaces, optional pure-Node `onnxruntime-node` PP-OCR, and opt-in harness-enforceable Verifiable Claim Gate (`pdf_verify_claim` + signed attestations + Stage 1 deterministic checks + Stage 2 pluggable local ONNX / `Jev` / `Gemini Decisions API` / OpenAI-compatible verifiers).
- **Files Changed:** Created `docs/V4-STRATEGIC-PLAN.md`, updated `HANDOFF.md` and `DEVELOPMENT-LOG.md`. Zero source-code, test, schema, or git-branch changes performed; execution is held pending explicit owner authorization.

## 2026-12-03 — Phase 1: Critical Bugs, Security Hardening & Runtime/Cache/IPC Performance

- **Agent / Model:** Google Antigravity (Gemini 4 Neon)
- **Starting State:** `main` at `0e07a02` (synced onto `v3.3.1` / `a0311c5`, `rev 39`).
- **Changes Shipped:**
  - `src/runtime/subprocess.mjs`, `src/runtime/render-worker.mjs`, `src/runtime/extract-worker.mjs`: Replaced Windows 250 ms `powershell.exe` CIM polling with abortable adaptive monitoring (750 ms initial / 1,500 ms interval for caps >= 128 MiB; 250 ms for tight caps), added pooled idle-timed isolated `render-worker.mjs` with direct clipped rendering + atomic writes + `JPEG_OUTPUT_QUALITY`, lazy-loaded OCR probes and mapped missing required OCR to `ocr_unavailable`.
  - `src/cache/cache-manager.mjs`, `src/runtime/document-manager.mjs`, `src/runtime/table-selection.mjs`, `src/runtime/budget.mjs`, `src/server/create-server.mjs`: Compact cache JSON, binary derived render storage + wired `loadDerivedAsset()` with deep-cloned `budget`, debounced `evict()`, cached Windows ACL marker, dead-PID lock reaping, lazy `pdfBytes` disk reads, singleton shared embedder, fixed `includeElementTypes`, `pdf_open({})`, partial re-open without `pages`, single-pass `documentInfo` + manifest Markdown check, $O(R \cdot C)$ `selectTable()`, eliminated `Set` cloning in `applyResultBudget()`, valid JSON `compactText()`, and consistent base64 wire-byte inline checks.
  - `src/security/source.mjs`, `src/config/runtime.mjs`, `src/core/crypto.mjs`, `src/index.mjs`, `src/backend/*`, `src/pdf/page-data.mjs`, `src/model/canonical.mjs`, `src/model/geometry.mjs`, `src/markdown/export.mjs`: Tolerate missing `allowRoots`, block hex IPv4-mapped IPv6 (`::ffff:7f00:1`) and zone IDs, enforce total remote fetch deadline, accept `%PDF-` within first 1,024 bytes, support `PDF_DECOMPILER_ALLOW_ROOTS`, fix `stableJson` `undefined` keys, symlink entrypoint + `--help`/`--version`, native RGBA pixmap fast-path, lazy MuPDF open + XMP metadata merge, cached target viewports without active-page `cleanup()`, fixed `insertionHint` (`- 500`), stack-safe geometry loops, and buffered Markdown export writes.
- **Validation:** Added `test/phase1-regressions.test.mjs` (6 new regression tests). Passed `npm run check`, `npm run docs:check`, `npm test` (`136` passed, `0` failed, `15` skips, including both Windows worker-tree termination tests), and `npm run test:local-pdfs` (`Heavy Test One.pdf` 94pp in `8.81 s`).

## 2026-12-03 — Phase 2: Extraction Accuracy, Routing, Layout, Tables & Live OCR Hardening (`rev 40`)

- **Agent / Model:** Google Antigravity (Gemini 4 Neon)
- **Starting State:** `main` at `692ee49`.
- **Changes Shipped:**
  - `src/extract/router.mjs`, `src/extract/images.mjs`, `src/extract/page-processor.mjs`, `src/extract/document.mjs`: Evaluated `scan_like` before `visual` (fixing stamped scans with 1–10 native words), added CJK-aware `wordCount`, replaced `unionBBoxes` `rasterCoverage` with 32×32 occupancy grid, tracked `setFillGray`/`setFillCMYKColor` white backgrounds, capped `vectorBounds` at 2,048, replaced throwaway PNG encode in `renderPageCanvas` with sampled-grid blank check, skipped `resolveObjAsync` stalls on `inline-*`/`repeat-*`, enabled `mixed` visualType OCR recovery & 0-confidence retry, skipped redundant 2nd `buildTextBlocks`, replaced per-page `JSON.stringify` byte counting with arithmetic estimator.
  - `src/extract/text.mjs`, `src/extract/headers-footers.mjs`, `src/extract/vector-lattice-tables.mjs`, `src/extract/ocr-tables.mjs`, `src/backend/mupdf-runtime.mjs`, `src/model/canonical.mjs` (`EXTRACTION_REVISION = 40`): Guarded in-column headings from slicing adjacent columns while preserving full-width/TOC dividers, replaced non-transitive sorts with strict `yTop || x`, upgraded proportional `headers-footers` zones + `yBottom` + Roman numerals, preserved remapped `rowSpan` on empty-row pruning, added accounting negative & currency regex support + `mergeCurrencyOnlyColumns` (`$` + `88,136` → `$ 88,136`), and composited MuPDF RGBA pixmaps onto opaque white (`pixmap.clear(255)`).
- **Validation:** Added `test/phase2-regressions.test.mjs` (4 tests). Passed `npm run schemas:generate`, `npm run check`, `npm run docs:check`, `npm test` (`140` passed, `0` failed, `15` skips), live `PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr` (`22/22` passed), and `npm run test:local-pdfs` (`Heavy Test One.pdf` 94pp in `7.29 s`).

---

## 2026-12-03 — Phase 3: Retrieval Overhaul, v4.0 MCP Surface & Verifiable Claim Gate

- **Agent / Model:** Google Antigravity (Gemini 4 Neon)
- **Starting commit:** `9c5adc0` (Phase 2, `rev 40`)
- **Objective:** Upgrade BM25 to an inverted postings index and semantic cache to packed binary `Float32Array`, cut the v4.0 MCP schema (`SCHEMA_VERSION = 4.0.0`) with one-shot `source` paths, `pdf_search_folder`, `roots/list`, and `hidden_text_suspected` diagnostics, and ship the two-stage Verifiable Claim Gate (`pdf_verify_claim`, HMAC-SHA256 attestations, live TypeSafe AI Jev + pluggable adapters, Stop Hook).
- **Key files added/changed:**
  - Retrieval & cache: `src/search/bm25.mjs` (`BM25_INDEX_VERSION = 5`), `src/search/semantic.mjs`, `src/cache/cache-manager.mjs`.
  - Verifiable Claim Gate: `src/verify/attestation.mjs`, `src/verify/deterministic.mjs`, `src/verify/providers/jev.mjs`, `src/verify/providers/adapters.mjs`, `src/verify/claim-gate.mjs`, `src/verify/index.mjs`, `examples/hooks/verify-claims-hook.mjs`.
  - v4.0 MCP surface & diagnostics: `src/model/canonical.mjs`, `src/config/runtime.mjs`, `src/security/source.mjs`, `src/server/schemas.mjs`, `src/server/create-server.mjs`, `src/runtime/document-manager.mjs`, `src/extract/page-processor.mjs`, `scripts/generate-schemas.mjs`, `schemas/*.json`.
  - Tests & benchmark: `test/verify-claim-gate.test.mjs`, `test/v4-ergonomics.test.mjs`, `test/verify-jev-live.test.mjs`, `docs/VERIFICATION-BENCHMARK.md`.
- **Verified results:**
  - `npm run schemas:generate`, `npm run check`, `npm run docs:check` (34 Markdown files): PASS.
  - `npm test`: `149` passed, `0` failed, `16` skipped.
  - Live TypeSafe AI Jev benchmark (`PDF_DECOMPILER_TEST_JEV=1 node --test test/verify-jev-live.test.mjs`): `12/12` passed (`100%` precision/recall across 4 positive controls + 8 negative traps: wrong year, wrong unit billions/thousands, wrong scope segment vs consolidated, accounting-negative sign flip, miscomputed ratio, swapped entity, unsupported extrapolation; `5/8` negative controls short-circuited in Stage 1 in `0–1 ms` / `0` tokens; `7` Stage 2 calls via `jev-1.14.0` in `153–209 ms` each, `4,160` total tokens).
- **Next action:** Execute Phase 4 — pure-Node `onnxruntime-node` PP-OCR + Apache-2.0 PDFium WASM / PDF.js vector backend migration gated on frozen 90-PDF native olmOCR held-out parity (`>= rev 39`).

---

## 2026-12-03 — Phase 4: Zero-Python Pure-Node ONNX PP-OCR & Apache-2.0 PDFium Migration (`rev 41`)

- **Agent / Model:** Google Antigravity (Gemini 4 Neon)
- **Starting commit:** `473a519` (Phase 3)
- **Objective:** Replace AGPL `mupdf` with permissive Apache-2.0/MIT PDFium WASM (`@hyzyla/pdfium`) + PDF.js v5 DrawOPS CTM vector path extraction gated on frozen 90-PDF native olmOCR held-out parity (`>= rev 39`), add zero-Python pure-Node `onnxruntime-node` PP-OCR (`ocrEngine: 'onnx'`), and relicense the repository cleanly to **`Apache-2.0`**.
- **Key files added/changed/removed:**
  - Added: `src/backend/pdfium-runtime.mjs`, `src/backend/pdfjs-vectors.mjs`, `src/extract/ocr-models.mjs`, `src/extract/ppocr-worker.mjs`, `src/extract/ocr-onnx-node.mjs`, `test/ocr-onnx-node.test.mjs`.
  - Removed: `src/backend/mupdf-runtime.mjs`, `src/backend/mupdf-page-data.mjs`, npm dependency `mupdf`.
  - Updated: `src/backend/hybrid-document-backend.mjs`, `src/runtime/render-worker.mjs`, `src/model/canonical.mjs` (`EXTRACTION_REVISION = 41`, `backend: 'hybrid-pdfium-pdfjs'`), `src/config/runtime.mjs`, `src/extract/document.mjs`, `src/extract/page-processor.mjs`, `LICENSE` (Apache-2.0), `NOTICE`, `THIRD_PARTY_NOTICES.md`, `package.json`, `manifest.json`, `scripts/check-licenses.mjs`, `scripts/check-repository.mjs`, `scripts/verify-packages.mjs`, `test/evaluation.test.mjs`, `test/ocr-integration.test.mjs`.
- **Verified results:**
  - **90-PDF blind held-out olmOCR parity gate (`artifacts/layout-eval-v1/prod-v41-pdfium-heldout` vs `prod-v36-heldout`, 421 checks):** `headers_footers` `31.2%` (`20/64`), `long_tiny_text` `51.2% -> 52.0%` (`66/127`, `+0.8 pp`), `multi_column` `57.1% -> 62.7%` (`79/126`, `+5.6 pp`), `tables` `54.8% -> 56.7%` (`59/104`, `+1.9 pp`), **overall micro `50.8% -> 53.2%` (`224/421`, `+2.4 pp`), macro `48.6% -> 50.7%` (`+2.1 pp`)**.
  - **Live Tesseract OCR (`PDF_DECOMPILER_TEST_OCR=1 npm run test:ocr`):** `22/22` passed (`19.75 s`).
  - **Live pure-Node ONNX PP-OCR (`PDF_DECOMPILER_TEST_ONNX_OCR=1 node --test test/ocr-onnx-node.test.mjs`):** `2/2` passed in `387 ms` (PP-OCRv6 Small ONNX weights, zero Python).
  - **License check (`npm run license:check`):** `89` packages checked, **0** copyleft-only dependencies (`Apache-2.0`, `MIT`, `BSD`, `ISC`).
  - **Local real-world PDFs (`npm run test:local-pdfs`):** `Heavy Test One.pdf` 94pp `7.38 s`, `Medium Test One.pdf` 16pp `1.14 s`, `Medium Test Two.pdf` 30pp `2.31 s`.
- **Next action:** Execute Phase 5 — unified CLI (`src/cli/index.mjs`), Agent Skill (`skills/pdf-decompiler/SKILL.md`), cross-platform CI, `pdf-decompiler@4.0.0` package/README/CHANGELOG/MIGRATION, full release gates, npm publish + GitHub Release `v4.0.0`.

---

## 2026-12-03 — Phase 5: Unified CLI, Agent Skill, Cross-Platform CI & `v4.0.0` Release

- **Agent / Model:** Google Antigravity (Gemini 4 Neon)
- **Starting commit:** `9b3ae81` (Phase 4)
- **Release commit / tag:** `8d63c2f` / `v4.0.0`
- **Objective:** Ship unified CLI (`src/cli/index.mjs`), Agent Skill (`skills/pdf-decompiler/SKILL.md`), cross-platform CI (`windows-latest`, `ubuntu-latest`, `macos-latest`), `pdf-decompiler@4.0.0` package/README/CHANGELOG/MIGRATION, pass all release gates, publish GitHub Release `v4.0.0`, and publish `pdf-decompiler@4.0.0` to npm.
- **Key files added/changed:**
  - Added: `src/cli/index.mjs`, `skills/pdf-decompiler/SKILL.md`, `test/cli.test.mjs`.
  - Updated: `src/index.mjs`, `src/backend/pdfjs-vectors.mjs` (added `import '../../pdfjs-polyfill.mjs'` to fix isolated `--omit=optional` consumer installs without `@napi-rs/canvas`), `package.json`, `package-lock.json`, `manifest.json`, `.github/workflows/ci.yml`, `scripts/check-repository.mjs`, `scripts/release-verify.mjs` (Node 24 Windows `npm-cli.js` spawn), `test/migration.test.mjs`, `README.md`, `CHANGELOG.md`, `MIGRATION.md`.
- **Verified release gates:**
  - `npm run schemas:generate`, `npm run check` (`75,592` paths), `npm run docs:check` (`35` Markdown files), `npm run fixtures:verify` (`47` fixtures), `npm run license:check` (`89` packages, `0` copyleft-only), `npm run evaluation:verify`, `npm audit --omit=dev --audit-level=high` (`0` vulnerabilities), `npm audit --audit-level=high` (`0` vulnerabilities), `PDF_DECOMPILER_PUBLICATION_AUTHORIZED=true node scripts/release-verify.mjs --release-time` (`pdf-decompiler` unclaimed).
  - `node scripts/verify-packages.mjs artifacts/package-verification-4.0.0`: PASS (`pdf-decompiler-4.0.0.tgz` `570,316` B SHA-256 `3d79b46fed...`, `pdf-decompiler-4.0.0.mcpb` `1,754` files, `pdf-decompiler-4.0.0.spdx.json`, `checksums.sha256`, isolated `--omit=optional` consumer MCP extraction verified).
  - Tests: `151` passed, `0` failed, `17` intentional gated skips (`test/cli.test.mjs` verified end-to-end on `evaluation/samples/sample-annual-report.pdf`), `22/22` live Tesseract OCR, `2/2` live pure-Node ONNX PP-OCR (`387 ms`), `12/12` live TypeSafe AI Jev benchmark (`1.15 s`).
- **Published artifacts & blocker:**
  - **GitHub Release `v4.0.0`:** https://github.com/noobieisgod/pdf-decompiler-mcp/releases/tag/v4.0.0 (live with `.tgz`, `.mcpb`, `.spdx.json`, `checksums.sha256`).
  - **npm publish blocker:** `npm publish --access public` as `noobieisgod` returned `E403: Two-factor authentication or granular access token with bypass 2fa enabled is required to publish packages`. User can publish in one command with `npm publish --access public --otp=<6-digit-code>`.

---

## 2026-12-03 20:25 +08:00 — v4.0.1 Post-Release Adversarial Audit & Full Hardening

- **Agent / Model:** Google Antigravity (Gemini 4 Neon, High orchestrator + 4 parallel Flash fixer subagents on disjoint file sets)
- **Starting commit:** `ebf1a6c` (`Update LICENSE` on `origin/main`, rebased cleanly preserving user license update)
- **Objective:** Conduct an honest, adversarial 4-track audit of the entire `v4.0.0` release (Backend/OCR, MCP/Security/Retrieval, Claim Gate/CLI, Docs/Packaging/CI/QA), diagnose the live Ubuntu CI failure (`46996859365`), fix all genuine Critical, High, and Medium findings, verify end-to-end across all gates (including live ONNX PP-OCR, live TypeSafe AI Jev, package verification, and 6-job cross-platform CI), and ship `v4.0.1`.
- **Key Findings & Fixes Implemented:**
  - **Linux CI & Render Subprocess (`src/runtime/subprocess.mjs`, `render-worker.mjs`, `pdfium-runtime.mjs`):** Fixed `usePrlimit` reading `pdfBytes.length` when `pdfBytes === null` (disk-backed `pdfPath`); wrapped every PDFium `doc.getPage()` in `try/finally page.close?.()` fixing WASM handle leaks; pre-scaled oversized CAD/poster pages (`> max(maxDimension, 1600)`); serialized `render-worker.mjs` stdin and hardened `RenderWorkerPool`.
  - **Pure-Node ONNX PP-OCR (`ocr-onnx-node.mjs`, `ppocr-worker.mjs`, `ocr-models.mjs`, `page-processor.mjs`, `extract-worker.mjs`):** Fixed synchronous `close()` crashing `document.mjs:530`, fixed `recognize()` to use `geometry.pageWidth`/`pageHeight` and `buildRapidOcrResult()` (fixing missing `ok` and `NaN` bboxes), removed silent Tesseract fallback, added `ocrPolicy: 'required'` preflight for `onnx`, raised `recW` cap to 2048 + transitive row sort + RGBA bounds check, and pinned ModelScope PP-OCRv5 mobile models to commit `b8ff564a23de421e7144385bfe120fe2bb869932` with mandatory SHA-256 verification before rename.
  - **Extraction & Diagnostics (`pdfjs-vectors.mjs`, `hybrid-document-backend.mjs`, `page-data.mjs`, `page-processor.mjs`, `document.mjs`, `vector-lattice-tables.mjs`, `images.mjs`, `headers-footers.mjs`):** Made PDF.js vector extraction lazy; added Form XObject / `beginGroup` / curve subpath / transparent-color handling; revived dead `hidden_text_suspected` detection via viewport-transformed `fontSize`/`offPage` + split-span buffer; fixed `decompressedBytes` (`pageRes.textBlocks`, table cells, annotations, links) and `documentBackend.destroy()`; fixed `mergeCurrencyOnlyColumns` super-header span guard; added exact 2D X-sweep union `rasterCoverage`; tightened Roman numeral regex.
  - **Cache, Retrieval & Security (`cache-manager.mjs`, `semantic.mjs`, `bm25.mjs`, `schemas.mjs`, `source.mjs`, `document-manager.mjs`, `create-server.mjs`, `table-selection.mjs`):** Fixed `withLock` live-PID preservation (`lockId` + atomic reap), `scheduleEvict`/`close` race, Windows ACL marker gating, `saveGeneration` binary `semantic.bin` persistence + `binSha256`, `dot()`/`searchSemantic()` `NaN` rejection, single-count RRF + merged citations, BM25 highest-scoring group anchor + page-wide `matchedTerms` + cross-doc `occurrences` tie-break, strict `SearchResultSchema`/`CompactElementSchema`/`LegacyBoundingBoxSchema`, IPv6 SSRF ranges (`::/96`, `::ffff:0:0:0/96`, `100::/64`, `2001::/32`) + fail-closed `ipDenied` + wall-clock `AbortController`, `searchFolder` `denyRoots` pruning/basename/handle cleanup, bounded `sourceRefCache` LRU, `roots/list` operator confinement + `notifications/roots/list_changed`, `compactText()` branch for `pdf_verify_claim`, and `selectTable` mid-table/row-1 budget fixes.
  - **Claim Gate, Stop Hook & CLI (`src/verify/*`, `examples/hooks/verify-claims-hook.mjs`, `src/cli/index.mjs`, `src/index.mjs`, `src/config/runtime.mjs`):** Enforced offline privacy-by-default for `provider: 'auto'` (opt-in via `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` or explicit remote `provider`), removed `'local-onnx'` stub, fixed Stage 1 per-source/per-row scaling (EPS exemption), natural-English loss cues, `($42.5 million)`/`(15%)` accounting parens, currency mismatch, negation polarity, contextual years, relative `absTol`, and never short-circuiting Stage 2 Jev; hardened Stop Hook with real canonical ID regex (`block:\d+:\d+`), fail-closed key enforcement, and claim-bound replay checks; migrated CLI to `node:util` `parseArgs`, fixed `setup --client vscode` (`servers` schema), `gate` `.attestation` unwrapping, `persistent` cache default, and upgraded `doctor`.
  - **Packaging, CI & Docs (`package.json`, `manifest.json`, `scripts/*`, `.gitattributes`, 13 docs):** Moved `onnxruntime-node` to optional `peerDependencies` (`.mcpb` dropped from ~323 MB to 30.6 MB), moved `@napi-rs/canvas` to `dependencies`, pinned `@hyzyla/pdfium` to `3.0.0`, fixed cross-platform npm execution in `release-verify.mjs` & `verify-packages.mjs`, fixed `citationCorrect` in `benchmark.mjs` & scoped PURL encoding in `generate-sbom.mjs`, added `.gitattributes` LF rules, and updated all 13 stale v3/MuPDF/AGPL/8-tool docs.
- **Validation & Reproduction Commands:**
  - `npm install --package-lock-only` (73 packages, 0 vulnerabilities) & `npm run schemas:generate`
  - `npm run check` (75,667 paths), `npm run docs:check` (35 Markdown files), `npm run fixtures:verify` (47), `npm run license:check` (72 permissive packages), `npm run evaluation:verify`, `npm run benchmark`, `npm audit --audit-level=high` (0 vulnerabilities)
  - `npm test`: **160 pass, 0 fail** (17 intentional gated skips), including 9 new regression tests in `test/v4-audit-fixes.test.mjs` and tightened non-tautological `test/cli.test.mjs`
  - Live TypeSafe AI Jev (`$env:PDF_DECOMPILER_TEST_JEV='1'; node --test test/verify-jev-live.test.mjs`): **12/12 pass** (100% precision/recall, all 12 Stage 2 semantic, 1.95 s, 7,602 tokens)
  - Live ONNX PP-OCR (`node src/index.mjs ocr install` + `DocumentManager` `ocrEngine: 'onnx'` on `image-ocr.pdf`): SHA-256 verified downloads (`4.8 MB` det + `16.6 MB` rec) and end-to-end extraction succeeded
  - `npm run test:local-pdfs`: passed (Heavy Test One 94p 7.45 s, Medium Test One 16p 1.54 s, Medium Test Two 30p 2.28 s)
  - `node scripts/verify-packages.mjs artifacts/package-verification-4.0.1`: `pdf-decompiler-4.0.1.tgz` (598,608 B, 117 files), `pdf-decompiler-4.0.1.mcpb` (30,669,235 B), `pdf-decompiler-4.0.1.spdx.json` (5,127 B)
- **Next action:** Push `v4.0.1` + tag to GitHub, confirm all 6 cross-platform CI jobs pass green, publish GitHub Release `v4.0.1`, and let user run `npm publish --access public --otp=<code>`.

---

## 2026-12-03 20:49 +08:00 — GitHub/npm SEO, Human README Rewrite & GitHub Pages Site

- **Agent / Model:** Google Antigravity (Gemini 4 Neon orchestrator + 2 parallel Flash subagents on disjoint files)
- **Starting commit:** `b56f1bc` (`v4.0.1` GitHub Release live, 6/6 Cross-Platform CI green)
- **Objective:** Improve GitHub, npm, Google, and AI-search (GEO) discoverability, rewrite `README.md` in a natural human engineering voice, build a static editorial website deployed via GitHub Pages, and adopt concise human-like commit messages going forward.
- **Changes:**
  - `README.md` & `package.json`: Rewrote README in direct engineering prose (0 em-dashes, embedded walkthrough GIF + crop proof PNG, preserved `#mcp-tool-surface` anchor); updated `package.json` `description`, `homepage`, canonical `pdf-decompiler-mcp` repo URLs, and 20 npm `keywords`.
  - `website/` & `.github/workflows/pages.yml`: Created static editorial site (`index.html`, `claim-gate.html`, `mcp-setup.html`, `styles.css`, `app.js`, `robots.txt`, `sitemap.xml`, `llms.txt`, `.nojekyll`, `assets/og-card.png`, copied demo GIF & crop PNG) with `SoftwareApplication`, `FAQPage`, `TechArticle`, and `HowTo` JSON-LD + Open Graph / Twitter cards.
  - GitHub repo metadata: Updated description, homepage (`https://noobieisgod.github.io/pdf-decompiler-mcp/`), 20 topics, and enabled GitHub Pages (`build_type=workflow`).
- **Validation:** `npm run check` (75,780 paths), `npm run docs:check` (35 Markdown files), `node --test test/cli.test.mjs test/v4-audit-fixes.test.mjs` (10/10 pass), `node --check website/app.js`, JSON-LD parse validation, and live HTTP 200 checks on deployed GitHub Pages URLs.

## 2026-12-03 SciEGQA figure evidence (Codex, GPT-6)

- Reproduced the v4.0.0 report on ed4fca1 through local MCP stdio. Accurate page retrieval did not identify the plot legend. A figure-only crop verified that rendering was already capable of showing both values. The wrong caption was selected using an overly wide horizontal window and distance to the image top.
- Matched captions by real horizontal overlap and edge gap, prioritizing an explicit figure label. For a page-level visual question, redirected a nearby text continuation to its unique labeled figure on the same page. Exact-phrase and ordinary text controls preserve their citations.
- Bumped extraction revision to 42 and BM25 search revision to 6. Integrated the reviewed patch into main. Two targeted suites passed all 41 tests. Page search uses geometric proximity as a fallback and does not establish semantic correspondence between a paragraph and a figure. The public-case replay and exact commands are in artifacts/promotion-sciegqa/ of the primary checkout. No benchmark-wide score or release claim.
