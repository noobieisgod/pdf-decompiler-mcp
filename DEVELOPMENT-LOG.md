# Development Log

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
