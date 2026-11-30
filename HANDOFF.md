# Handoff

**Last updated:** 2026-11-30 (OpenAI Codex / GPT-6, 3.3.0 release candidate)

**Active branch:** `main`

**Candidate:** Based on `bdeedd7`, extraction revision 35. Local release gates and both live OCR suites passed. The sibling official benchmark kit now isolates each SHA and OCR configuration. Three scanned PDFs yielded 2/3 Tesseract accepts with one retained empty prediction and 3/3 RapidOCR accepts. Full benchmark scoring and manual desktop checks are pending. Candidate packages, SBOM, MuPDF source, checksums, and the commit receipt are under `artifacts/package-verification-3.3.0/`.

**Verified reliability commit:** `9c21459` (`EXTRACTION_REVISION = 35`). [Windows CI](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318391), [Compatibility](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318170)

**Semantic stdio fix:** `5f7cebb`. Final Windows gates reported 124 passed and 15 skipped in the default suite, 22 live Tesseract tests passed and six live RapidOCR tests passed.

**Working tree notes:** Five `schemas/*.json` files (`pdf_close.output`, `pdf_get_pages.input`, `pdf_open.output`, `pdf_render_page.input`, `pdf_render_page.output`) have pre-existing CRLF/LF-only git status entries, plus untracked `test/fixtures/generated/desktop.ini`; left untouched.

## Architecture Map

| Boundary | Key Files | Role |
| --- | --- | --- |
| Entry & MCP server | `src/index.mjs`, `src/server/create-server.mjs`, `src/server/schemas.mjs` | 8 stdio MCP tools, structured envelopes, resource URIs, `doctor` (supports `--ocr-engine`, `--rapidocr-python`, `--ocr-threads`) |
| Backends | `src/backend/hybrid-document-backend.mjs`, `mupdf-runtime.mjs`, `mupdf-page-data.mjs`, `pdfjs-backend.mjs` | Hybrid MuPDF + PDF.js text, geometry, struct tree, abort-early bounded page vectors (`withMupdfPageVectors`), rendering |
| Worker isolation & limits | `src/runtime/document-manager.mjs`, `extract-worker.mjs`, `render-worker.mjs`, `subprocess.mjs`, `parser-errors.mjs` | Isolated child extraction/rendering, deadlines, memory caps, sanitized codes |
| Routing & page processing | `src/extract/router.mjs`, `page-processor.mjs`, `document.mjs`, `headers-footers.mjs` | Page profiling, `filtered`/`native`/`ocr`/`visual_fallback` routing, RapidOCR session lifecycle, oversized-page render-scale cap, boilerplate stripping |
| Layout & reading order | `src/extract/text.mjs` | Font-scaled line segmentation, recursive XY-Cut++ spatial segmentation, column-local paragraph merging, vertical CJK |
| Tables & vector regions | `src/extract/tables.mjs`, `vector-table.mjs`, `vector-lattice-tables.mjs`, `raster-rules.mjs`, `vector-regions.mjs`, `ocr-tables.mjs` | Tagged tables, banded financial tables, bounded vector lattice & booktabs tables (`VECTOR_TABLE_LIMITS`), bounded raster rule extraction (`RASTER_RULE_LIMITS`) feeding scanned lattice/booktabs tables for RapidOCR & Tesseract fallback, borderless spatial tables |
| Raster & OCR | `src/extract/ocr.mjs`, `ocr-rapidocr.mjs`, `rapidocr-worker.py`, `ocr-deskew.mjs`, `ocr-spread.mjs`, `images.mjs` | Default Tesseract 5.5 TSV + bounded opt-in offline RapidOCR (`python -I`, PP-OCRv6 Small ONNX), quality/confidence gates, `ocr_uncertain_numbers` warnings, OSD/deskew/spread/resolution retries |
| Canonical model & Markdown | `src/model/canonical.mjs` (`EXTRACTION_REVISION = 35`), `geometry.mjs`, `src/markdown/export.mjs`, `serializer.mjs` (`MARKDOWN_SERIALIZER_REVISION = 3`) | Format 4 generation-bound records, isolated `ocrEngine` cache fingerprints, citations, deterministic Markdown projection |
| Retrieval, budgets & cache | `src/search/bm25.mjs` (`BM25_SEARCH_REVISION = 4`, `BM25_INDEX_VERSION = 4`), `semantic.mjs`, `src/runtime/budget.mjs`, `cursor.mjs`, `table-selection.mjs`, `src/cache/cache-manager.mjs` | NFKC BM25 with IDF-weighted page coverage & high-IDF snippet anchoring, optional semantic/RRF, signed v3 cursors, atomic generation cache |
| Security | `src/security/source.mjs` | Deny-by-default path roots, DNS-pinned HTTPS, preflight checks |

## Shipped & Verified Milestones

1. **Independent Full 1,403-Page olmOCR-Bench Retest (`ca47069`, rev 33) & Paired Latency Profile:**
   - Verified full olmOCR-Bench (`4d342e4` rev 30 -> `ca47069` rev 33, default Tesseract `eng`): overall **`26.0% ± 0.9 pp -> 38.5% ± 1.0 pp`** (`+12.5 pp`), `multi_column` `14.3% -> 54.8%`, `long_tiny_text` `12.7% -> 52.3%`, `tables` `29.7% -> 54.9%`, `headers_footers` `42.2% -> 35.1%`, `old_scans` `17.9%`, `arxiv_math` `0.5%`, `old_scans_math` `0.0%`; empty `128 -> 102`, failed checks `6,237 -> 5,468`, parser errors `0`, peak tree RSS `1,219.8 MB -> 1,137.7 MB`.
   - Controlled same-machine paired 30-page profiling across `4d342e4` / `ca47069` / `f2653b9` proved end-to-end subprocess latency is unchanged (`549.1 ms -> 558.8 ms -> 547.8 ms` median; `25.34 s -> 25.72 s -> 25.35 s` total), attributing the cross-run `413.73 ms -> 737.42 ms` shift to host/process-spawn scheduling variance rather than a native algorithmic regression. See [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md).
2. **Priority A — Bounded Opt-In Local RapidOCR Provider (`EXTRACTION_REVISION = 35`):**
   - Integrated `src/extract/rapidocr-worker.py` and `src/extract/ocr-rapidocr.mjs` behind `ocrEngine: 'tesseract' | 'rapidocr'` (default `'tesseract'`), `rapidocrPython`, and `ocrThreads` (`1..4`, default `2`, 24% faster than `1` thread: `6,055 ms` vs `7,945 ms`).
   - Enforces `python -I` offline execution with bundled Apache-2.0 PP-OCRv6 Small ONNX weights, `ensure_ascii=True` JSON-lines stdout (preventing Windows `cp1252` `UnicodeEncodeError`), serialized per-session queuing, per-page deadlines + `SIGKILL`, isolated cache generation fingerprints, zero-hallucination negative controls (`blank.pdf`, `raster-photograph.pdf`, `vector-diagram.pdf`, `scan-unreadable.pdf`), and `ocr_uncertain_numbers` warnings.
   - Untruncated production `DocumentManager` validation succeeded on **55/55** scanned pages (`0` empty, `0` invalid boxes): scanned olmOCR `long_tiny_text` reached **85.9% (61/71, `+64.8 pp` over Tesseract)**, and blind held-out `omni-heldout-20` full-page median similarity rose `0.546 -> 0.639` (numeric recall `0.644 -> 0.870`). See [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md).
3. **Priority C Phase 2 — Generalized Raster-Ruled Scanned Table Reconstruction (`EXTRACTION_REVISION = 35`):**
   - Added pure-JS bounded `src/extract/raster-rules.mjs` (`RASTER_RULE_LIMITS`, `~34–58 ms` on 1,800px scans) detecting thin dark/gray/colored horizontal & vertical rules with 2 px speckle tolerance and dual-sided background-contrast guards against photos/banners.
   - Refined `src/extract/vector-lattice-tables.mjs` with wrapped multi-line cell subdivision guards and multilingual English/CJK prose-band separation, and wired raster-ruled lattice + booktabs reconstruction into both opt-in RapidOCR (`extractRapidOcrTables`) and default Tesseract fallback (`ocr-tables.mjs`).
   - Verified on stratified OmniDocBench table splits: DEV-15 matched **13/16 (81.2%)** with **`0/10`** false positives on `neg-prose-10.json` (rejected borderless `detectTables` on OCR lines at `7/10` FPs); blind `heldout-tables-15.json` via production `DocumentManager` matched **10/18 (55.6%, `0` spurious)** on default Tesseract and **9/18 (50.0%, `0` spurious, `0/10` prose FPs)** on opt-in RapidOCR with nearly 2× higher aligned grid similarity (`0.403` vs `0.215`) and higher numeric F1 (`0.474` vs `0.356`). See [docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md).
4. **Rev 35 Verification & Four-Arm Head-to-Head MCP Retrieval Evaluation (verified on `e0d797b`):**
   - **Native olmOCR non-regression (90 frozen held-out PDFs, 421 checks, default Tesseract):** `tables` `52.9% -> 53.8%`, `long_tiny_text` `49.6% -> 51.2%`, `multi_column` `57.1%` unchanged, `headers_footers` `31.2%` unchanged, overall micro `49.9% -> 50.6%` (`+0.7 pp`), macro `47.7% -> 48.4%`. See [docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md).
   - **RapidOCR `ocrThreads: 2` combined Node+Python process-tree RSS & numeric precision (`omni-heldout-20`):** Combined full tree peak RSS **`1,071.9 MiB`** (`918.5 MiB` worker Node + Python subtree; `976.1 MiB` headroom inside 2 GiB cap); text+table full-page numeric precision **`80.41%`** vs Tesseract's `71.66%` (`780` vs `483` TP numbers, `190` vs `191` false numbers, `0` invalid boxes). See [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md).
   - **Four-arm head-to-head MCP retrieval (`decompiler-bm25`, `decompiler-hybrid`, `jztan/pdf-mcp==3.8.0`, `pypdf-bm25`) on `reused-19` & brand-new disjoint `unseen-25` (21 unseen SEC filings, 14 unseen issuers):** On `unseen-25`, `decompiler-bm25` beat `jztan` on R@5 (`28.0%` vs `24.0%`), MRR@5 (`0.1647` vs `0.1613`), cold indexing (`2.78×` faster), warm search (`27×` faster), wire size (`5.3 KB` vs `6.8 KB`), and bbox citations (`120/120` valid vs `0`); `decompiler-hybrid` led all four arms in MRR@5 (`0.2000` wire / `0.2133` raw), R@3 (`28.0%` / `32.0%`), and supporting evidence in snippets (`40.0%` raw / `28.0%` wire), while revealing cold FP32 embedding (`35.5–57.1 s`, `1.58–1.68 GiB` RSS) and element-only wire-budget underutilization as next optimization targets. `src/search/bm25.mjs` and `src/search/semantic.mjs` were left unchanged. See [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md).
5. **Prior Shipped Milestones (Unchanged & Preserved):**
   - Priority B XY-Cut++ layout & Markdown safety (`af43721`, rev 32), Priority C native vector lattice/booktabs (`310d6ad`, rev 33), Priority D IDF-weighted page BM25 (`baa0301`, BM25 rev 4), and rev 34 bounds/OCR/OOM hardening (`f2653b9`).

## Precise Next Actions for Resuming Agent

Windows, Ubuntu and macOS confirmed timeout and aggregate-memory descendant cleanup on Node 22 and 24. Ubuntu Node 22 also passed a rerun of `46413651794` on the original commit. The first failure's cause remains unknown. The second milestone fixed actual stdio output validation for semantic-only hits and rejected page RRF and numeric-row replacement after DEV and hash-disjoint validation. See [development log](DEVELOPMENT-LOG.md) and [retrieval results](docs/MCP-RETRIEVAL-EVALUATION.md#native-fp32-stdio-follow-up).

1. **3.3.0 release gates:**
   - Collect the user's two 1,403-page olmOCR-Bench runs and optional 1,651-page OmniDocBench v1.6 RapidOCR run from the sibling kit. Use the SHA in `candidate-commit.txt` and the kit README commands. Record full scores and [manual desktop results](docs/CLIENT-COMPATIBILITY.md#manual-windows-checks-for-the-330-candidate), then follow the [release procedure](docs/RELEASE.md) to rebuild and verify the exact future release commit. Publication requires separate authorization.
2. **Hybrid/Semantic Retrieval Efficiency (Priority D Phase 3):**
   - Keep FP32 and 32-element batches. Use a fresh development sample to justify candidate reranking or source-aligned snippets before another unseen trial. Save native wire bytes and check computed answers against their source operands. The page RRF prototype increased the number of returned cited pages but did not improve held-out recall or snippet evidence.
3. **Investigate `headers_footers` Regression (`42.2% -> 35.1%` on full olmOCR-Bench):**
   - Audit failed `headers_footers` checks from the full `ca47069` retest to see whether XY-Cut++ or single-page header/footer handling caused the `-7.1 pp` drop, and test a principled fix on DEV before verifying on blind held-out.
4. **Borderless (`wireless_line`) Scanned Tables & Historical Scans (`old_scans`):**
   - Investigate precision-guarded borderless scanned-table clustering (avoiding the `7/10` prose FP mode of raw `detectTables` on OCR lines) and historical-scan preprocessing/recognition options.

## Active Local Artifacts (Gitignored)

- `artifacts/LOCAL-ENV.md`: Verified machine-local toolchain, venv, dataset, and competitor inventory.
- `artifacts/perf-audit/`: `compare_revisions.mjs`, `profile_subproc_vs_inproc.mjs`, `cold_imports.mjs`, `sample_30.json`.
- `artifacts/layout-eval-v1/`: Frozen 90+90 olmOCR manifests, `prod-v33-heldout/`, `prod-v35-heldout/`.
- `artifacts/ocr-eval-v1/`: Isolated `.venv` (`rapidocr==3.10.0`, `onnxruntime==1.32.0`, `psutil`, `pillow`), `omni-dev-20.json`, `omni-heldout-20.json`, `olmocr-scans-15.json`, `measure_rapidocr_rss_and_nums.py`, `prod-v35-heldout20-rss-report.json`.
- `artifacts/table-scan-eval/`: `dev-tables-15.json`, blind `heldout-tables-15.json`, `neg-prose-10.json`, `eval_dev_tables.mjs`, `eval_heldout_prod.mjs`, `score_tables.py`.
- `artifacts/semantic-eval-v1/`: SHA-256-verified `all-MiniLM-L6-v2-ONNX` (`model/`), `fetch_minilm.py`, `minilm_embedder.py`.
- `artifacts/financebench/`: `dev-9.json`, `blind-heldout-10.json`, `unseen-25.json` (`SHA-256 47697663...`), `unseen-25-audit.json`, `pdfs/` (9 filings), `pdfs-unseen/` (21 disjoint filings), `h2h-v2/` (`run_arm.mjs`, `run_with_rss.py`, `score_h2h.py`, `h2h-summary.json`).
- `artifacts/retrieval-validation/`: `disjoint.json`, `audit-disjoint.py`, `run-stdio.mjs`, `profile-stdio.py`, `score.py`, `summary.json`, matched predictions, and the archived experimental page fusion patch. Keep raw benchmark documents and labels local.
