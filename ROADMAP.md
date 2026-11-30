# Roadmap and Decision Gates

## 3.3.0 Release Candidate

- Automated release gates and both live OCR integrations passed locally. The sibling benchmark kit preserves the Tesseract baseline and supports opt-in RapidOCR with isolated outputs and recorded model hashes.
- Pending gates are full official benchmark results, manual Codex and Claude Desktop checks, and clean-machine Windows MCPB validation. Record the results before rebuilding and verifying the final release commit. [Desktop checklist](docs/CLIENT-COMPATIBILITY.md#manual-windows-checks-for-the-330-candidate) · [Release procedure](docs/RELEASE.md)

## Post-Baseline Development Priorities

Current official extraction baselines (`4d342e4f9f5696a87362e584b9dc2f95a96aa9e6`): **26.0% ± 0.9 pp** on olmOCR-Bench (1,403 predictions; 128 empty; 5,328 of 6,237 failures on nonempty pages) and **22.0118/100** on OmniDocBench v1.6 (1,651 predictions; 456 empty; text similarity 53.77%, reading-order 50.05%, formula CDM 8.19%, table TEDS 4.08%).

Independent full olmOCR-Bench retest of `ca47069` (`EXTRACTION_REVISION = 33`, prior to `f2653b9` rev 34 hardening and rev 35 opt-in RapidOCR / scanned tables; original baseline benchmark configuration retained): **38.5% ± 1.0 pp** overall (`multi_column` `14.3% -> 54.8%`, `long_tiny_text` `12.7% -> 52.3%`, `tables` `29.7% -> 54.9%`, `headers_footers` `42.2% -> 35.1%`, `old_scans` `17.9%`, `arxiv_math` `0.5%`, `old_scans_math` `0.0%`; empty `128 -> 102`, failed checks `6,237 -> 5,468`, parser errors `0`, peak sampled tree RSS `1,219.8 MB -> 1,137.7 MB`, summed time `1,528.66 s -> 2,051.37 s`, median latency `413.73 ms -> 737.42 ms`). Controlled same-machine paired profiling across `4d342e4` / `ca47069` / `f2653b9` on 30 representative pages confirmed end-to-end subprocess latency is unchanged (`549.1 ms -> 558.8 ms -> 547.8 ms` median). See [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md).

### Priority A: Modern Local OCR Evaluation and Bounded Integration

- **Status:** **Shipped as bounded opt-in provider (`EXTRACTION_REVISION = 35`, default remains `'tesseract'`).**
- **Verified results ([docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md)):** Integrated isolated offline `python -I` RapidOCR worker (`src/extract/rapidocr-worker.py`, `src/extract/ocr-rapidocr.mjs`) behind `ocrEngine: 'rapidocr'` (`PDF_DECOMPILER_OCR_ENGINE`, `PDF_DECOMPILER_RAPIDOCR_PYTHON`, `PDF_DECOMPILER_OCR_THREADS`, default `2`), with bundled Apache-2.0 PP-OCRv6 Small ONNX weights, `ensure_ascii=True` stdout encoding, per-page deadlines + `SIGKILL` cleanup, isolated cache generation fingerprints, and `ocr_uncertain_numbers` warnings. End-to-end production `DocumentManager` validation succeeded on **55/55** scanned pages with `0` invalid boxes, `0` hallucinations across all 4 negative controls, **85.9% (61/71, `+64.8 pp` over Tesseract)** on the scanned olmOCR `long_tiny_text` subset, and improved blind held-out OmniDocBench full-page median similarity (`0.546 -> 0.639`, numeric recall `0.644 -> 0.870`).
- **Remaining:** Full official 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 comparisons (default Tesseract vs opt-in RapidOCR), plus historical-scan (`old_scans`) recognition research.

### Priority B: Independent Deterministic Layout and Reading-Order Reconstruction

- **Status:** **Shipped (`9149f21` + `af43721`, `EXTRACTION_REVISION = 32`, `MARKDOWN_SERIALIZER_REVISION = 3`, CI green).**
- **Verified results ([docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md)):** Blind held-out olmOCR (90 unseen PDFs, 421 tests): `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, overall micro `27.3% -> 46.1%`. Independently verified on full 1,403-page olmOCR-Bench (`ca47069` rev 33): `multi_column` `14.3% -> 54.8%`, `long_tiny_text` `12.7% -> 52.3%`.
- **Remaining:** Further `headers_footers` precision (`42.2% -> 35.1%` on full olmOCR-Bench) and rotated-scan / historical spread refinements.

### Priority C: Table Reconstruction and Content Preservation

- **Status:** **Native vector tables + bounds hardening + raster-ruled scanned tables shipped (`310d6ad` rev 33 + `f2653b9` rev 34 + rev 35); purely borderless scanned tables still open.**
- **Verified results ([docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md)):** Native vector lattice & booktabs tables verified on full olmOCR-Bench (`29.7% -> 54.9%`, `+25.2 pp`). Revision 35 added bounded pure-JS raster rule extraction (`src/extract/raster-rules.mjs`) feeding `extractVectorTables` (refined with wrapped-cell guards and CJK/English prose-band separation) for both opt-in RapidOCR and default Tesseract fallback: `13/16` (81.2%) on DEV-15 with `0/10` false positives on `neg-prose-10.json` (rejecting borderless `detectTables` on OCR lines at `7/10` FPs), and on blind `heldout-tables-15.json` via production `DocumentManager`, `10/18` (55.6%, `0` spurious) on default Tesseract and `9/18` (50.0%, `0` spurious, `0/10` prose FPs) on opt-in RapidOCR with nearly 2× higher aligned grid similarity (`0.403` vs `0.215`) and numeric F1 (`0.474` vs `0.356`).
- **Remaining:** Precision-guarded borderless (`wireless_line`) scanned tables and purely borderless native tables.

### Reliability checkpoint

- Worker timeout and memory violations now terminate the worker tree. Windows, macOS and Ubuntu Node 22/24 passed the focused descendant tests at `9c21459`. Linux `prlimit --as` remains a per-process limit and aggregate working-set monitoring is sampled on all platforms. [Windows CI](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318391), [Compatibility](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46418318170)
- Keep Linux Node 22's address-space limit unchanged unless diagnostics isolate the intermittent parser exit. Enable debug logging on the first Linux corpus run to capture the original failure.

### Priority D: Unbiased Comparative MCP Retrieval Evaluation

- **Status:** **BM25 rev 4 shipped (`baa0301`) + four-arm head-to-head MCP & hybrid/semantic evaluation completed on `reused-19` and brand-new disjoint `unseen-25`.**
- **Earlier exploratory results ([measurement audit](docs/MCP-RETRIEVAL-EVALUATION.md#audit-of-the-rev-35-comparison)):**
  - On `unseen-25` (25 unseen FinanceBench questions across 21 disjoint SEC filings / 14 unseen issuers, manifest SHA-256 `47697663a3b5f181d0bdf66b66ac9bc71a20f1cf2474e3144de61785d8233bde`, dual 2,000-token wire and raw-evidence budgets): `decompiler-bm25` beat `jztan/pdf-mcp==3.8.0` on page Recall@5 (`28.0%` vs `24.0%`), MRR@5 (`0.1647` vs `0.1613`), cold indexing (`2.96 s` vs `8.24 s` med; `78.0 s` vs `183.9 s` total), warm search (`41.2 ms` vs `1,123.6 ms` med), wire size (`5,294 B` vs `6,836 B`), and verified bounding-box citations (`120/120` valid, `107/120` PyMuPDF text-overlapping vs `0` for `jztan` and `pypdf-bm25`). Plain `pypdf-bm25` failed on AES-encrypted `ADOBE_2022_10K.pdf` (`1/25` error).
  - `decompiler-hybrid` (`src/search/semantic.mjs` + SHA-256-verified `all-MiniLM-L6-v2-ONNX` FP32 RRF) achieved the highest MRR@5 (`0.2000` wire / `0.2133` raw), R@3 (`28.0%` wire / `32.0%` raw), and supporting-evidence-in-snippet rate (`40.0%` raw, `28.0%` wire) on `unseen-25`, and doubled numeric exactness on `reused-19` (`7/18` vs `3/18`), while exposing two concrete bottlenecks: cold FP32 embedding time (`35.5–57.1 s` med, `1,575.7–1,681.4 MiB` peak RSS) and element-only wire-budget underutilization (`4.6–4.9 KB` used of `8 KB`).
- **Decision:** Keep pinned FP32 and 32-element batches. The page RRF and table row prototypes did not meet the evidence gate. Use fresh source hashes, real wire frames, and source operand checks for future reranking or snippet work. Treat cold latency as a separate gate.

### Full Official Benchmark Decision Gate

- Opt-in bounded RapidOCR (Priority A) and raster-ruled scanned table reconstruction (Priority C phase 2) are now shipped in `EXTRACTION_REVISION = 35` (`e0d797b`), and Part A verification passed (zero native regressions on the 90-PDF olmOCR held-out replay: micro `49.9% -> 50.6%`, `tables` `52.9% -> 53.8%`; combined Node+Python peak process-tree RSS at `ocrThreads: 2` stayed at `1,071.9 MiB` total / `918.5 MiB` worker subtree, leaving `976.1 MiB` headroom inside the 2 GiB cap). Full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 re-runs (comparing default Tesseract and opt-in RapidOCR transparently under the original benchmark configuration) are now unblocked and ready to schedule.

---

## 3.0.0 Release and Security Gates (Baseline Invariants)

These foundational release gates remain permanently enforced across all iterations:

- Repository normalization: source at root, archival branch recorded, migration inventory committed, legacy bundles and duplicates removed.
- Canonical model and decomposition: generation-bound records, stable-within-generation IDs, hybrid extraction, lazy visual renders, hard processing limits.
- Security: deny-by-default path roots, DNS-pinned HTTPS, subprocess isolation, sanitized errors, no telemetry.
- Cache: content-addressed generations, privacy modes, permissions, locks, leases, corruption recovery, LRU, deletion verification.
- Retrieval: persisted BM25, optional pinned FP32 semantic search, BM25 fallback, RRF.
- MCP: eight tools, structured envelopes, citations, read-only resources, and explicit image delivery.
- Budgets and cursors: deterministic continuations, hard ceilings, signed query-digest cursors, key rotation.
- Compatibility: automated SDK and Inspector evidence; manual Claude Desktop and Codex rows remain a release gate.
- Packaging: isolated npm and MCPB stages, schema 0.4 validation, SBOM, checksums, file-list inspection.
- Documentation: generated schemas and all referenced documents, with README updated last.
- Release readiness: provenance, native-binary obligations, target-platform MCPB tests, npm name ownership, and explicit publication authorization.

Implementation gates may pass before external release gates. No package is published merely because repository validation passes.
