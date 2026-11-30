# Roadmap and Decision Gates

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

### Priority D: Unbiased Comparative MCP Retrieval Evaluation

- **Status:** **BM25 page-ranking & snippet anchoring shipped (`baa0301`, `BM25_SEARCH_REVISION = 4`, CI green) + 19-question deficit diagnosis completed; broader comparative evaluation still open.**
- **Verified results ([docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md)):** Replaced unweighted `terms.size` with language-agnostic page-IDF-weighted distinct-term coverage + soft page/element BM25 and high-IDF snippet anchoring (`9/9` R@5, `MRR@5 0.5463` on DEV topical; `2/9` DEV raw; `2/10` blind held-out raw). Per-stage diagnosis of all 15 raw misses confirmed `0/15` missing extracted text, `0/15` budget truncation, `3/15` TF-vs-coverage formula trade-offs (`00995`, `01198`, `01279`), `1/15` page-vs-block dilution (`01346`), and `11/15` lexical vocabulary / `FYxx` gaps missed by both Decompiler and `pypdf` BM25.
- **Remaining:** Run head-to-head stdio MCP comparison (`jztan/pdf-mcp==3.8.0` vs Decompiler rev 34 / BM25 rev 4) across the expanded 19-question set (measuring latency, RAM, citation/bbox fidelity, and numerical accuracy) and evaluate optional hybrid/semantic retrieval for vocabulary-mismatch queries.

### Full Official Benchmark Decision Gate

- Defer multi-hour full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 re-runs until the bounded opt-in RapidOCR provider (Priority A) is integrated and verified on subsets, then run full benchmarks (comparing default Tesseract and opt-in RapidOCR modes transparently).

---

## 3.0.0 Release and Security Gates (Baseline Invariants)

These foundational release gates remain permanently enforced across all iterations:

- Repository normalization: source at root, archival branch recorded, migration inventory committed, legacy bundles and duplicates removed.
- Canonical model and decomposition: generation-bound records, stable-within-generation IDs, hybrid extraction, lazy visual renders, hard processing limits.
- Security: deny-by-default path roots, DNS-pinned HTTPS, subprocess isolation, sanitized errors, no telemetry.
- Cache: content-addressed generations, privacy modes, permissions, locks, leases, corruption recovery, LRU, deletion verification.
- Retrieval: persisted BM25, optional pinned FP32 semantic search, BM25 fallback, RRF.
- MCP: exactly seven tools, structured envelopes, citations, read-only resources, explicit image delivery.
- Budgets and cursors: deterministic continuations, hard ceilings, signed query-digest cursors, key rotation.
- Compatibility: automated SDK and Inspector evidence; manual Claude Desktop and Codex rows remain a release gate.
- Packaging: isolated npm and MCPB stages, schema 0.4 validation, SBOM, checksums, file-list inspection.
- Documentation: generated schemas and all referenced documents, with README updated last.
- Release readiness: provenance, native-binary obligations, target-platform MCPB tests, npm name ownership, and explicit publication authorization.

Implementation gates may pass before external release gates. No package is published merely because repository validation passes.
