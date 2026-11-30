# Roadmap and Decision Gates

## Post-Baseline Development Priorities

Current official extraction baselines (`4d342e4f9f5696a87362e584b9dc2f95a96aa9e6`): **26.0% ± 0.9 pp** on olmOCR-Bench (1,403 predictions; 128 empty; 5,328 of 6,237 failures on nonempty pages) and **22.0118/100** on OmniDocBench v1.6 (1,651 predictions; 456 empty; text similarity 53.77%, reading-order 50.05%, formula CDM 8.19%, table TEDS 4.08%). See [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md).

### Priority A: Modern Local OCR Evaluation and Bounded Integration

- **Status:** **Evaluation gate PASSED** (`docs/OCR-EXPERIMENTS.md`: 40/40 per-page win rate on fresh 20-dev + 20-blind-heldout OmniDocBench across 10 strata; held-out char similarity `59.8% -> 93.9%`, numeric precision `78.2% -> 93.8%` with 3× fewer false numbers, `0/3,793` invalid boxes, `+62.0 pp` on scanned olmOCR `long_tiny_text`; CPU-only peak RSS `960 MiB`, warm median `5.4–6.0 s/page`).
- **Next:** Complete and validate the bounded, opt-in experimental local OCR provider (`ocrEngine: 'rapidocr'`, default remains `'tesseract'`) from the preserved prototype in `artifacts/ocr-eval-v1/provider-draft/`, enforcing isolated `python -I` execution, offline bundled Apache-2.0 ONNX weights, per-page deadlines, separate cache generation fingerprints, zero-hallucination negative controls, and explicit `ocr_uncertain_numbers` warnings. Do not replace the production default until integrated end-to-end validation and resource profiling pass.

### Priority B: Independent Deterministic Layout and Reading-Order Reconstruction

- **Status:** **Shipped (`9149f21` + `af43721`, `EXTRACTION_REVISION = 32`, `MARKDOWN_SERIALIZER_REVISION = 3`, CI green).**
- **Verified results ([docs/LAYOUT-EXPERIMENTS.md](docs/LAYOUT-EXPERIMENTS.md)):** Blind held-out olmOCR (90 unseen PDFs, 421 tests): `multi_column` `21.4% -> 57.9%`, `long_tiny_text` `16.5% -> 47.2%`, overall micro `27.3% -> 46.1%`.
- **Remaining:** Further multi-column / rotated-scan / historical spread refinements as informed by full benchmarks.

### Priority C: Table Reconstruction and Content Preservation

- **Status:** **Native vector tables + bounds/OCR hardening shipped (`310d6ad` rev 33 + rev 34 hardening); scanned/OmniDocBench tables still open.**
- **Verified results ([docs/TABLE-EXPERIMENTS.md](docs/TABLE-EXPERIMENTS.md)):** Added bounded MuPDF page-vector extraction (`withMupdfPageVectors`) and two-tier generalized vector lattice + booktabs table reconstruction (`src/extract/vector-lattice-tables.mjs`) while preserving banded financial tables (`readBands`), then hardened worst-case bounds (`VECTOR_TABLE_LIMITS`, abort-early MuPDF vector/glyph sentinels, `O(log(R+C))` cell lookup, exact `assignedSources` text preservation), fixed the masked scanned financial spread gutter regression (`ocr.mjs`), and resolved the OmniDocBench oversized-coordinate `subprocess_memory_limit` page (`page-processor.mjs`). Blind held-out olmOCR `tables` improved `39.4% -> 52.9%` (`+13.5 pp`), DEV `tables` `34.5% -> 64.5%` (`+30.0 pp`), overall blind held-out micro `46.1% -> 49.9%` (`+22.6 pp` over `4d342e4`).
- **Remaining:** Scanned / raster table reconstruction (608/665 OmniDocBench table segments had `has_pred=False` on baseline) once bounded modern OCR lands, plus purely borderless native tables.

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
