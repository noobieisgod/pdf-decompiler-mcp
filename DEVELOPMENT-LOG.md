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
