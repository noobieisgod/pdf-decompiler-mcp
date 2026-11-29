# Roadmap and Decision Gates

## Post-Baseline Development Priorities

Current official extraction baselines (`4d342e4f9f5696a87362e584b9dc2f95a96aa9e6`): **26.0% ± 0.9 pp** on olmOCR-Bench (1,403 predictions; 128 empty; 5,328 of 6,237 failures on nonempty pages) and **22.0118/100** on OmniDocBench v1.6 (1,651 predictions; 456 empty; text similarity 53.77%, reading-order 50.05%, formula CDM 8.19%, table TEDS 4.08%). See [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md).

### Priority A: Modern Local OCR Evaluation and Bounded Integration

- **Goal:** Expand paired recognition comparisons (PP-OCRv6 Small via RapidOCR/ONNX Runtime vs. Tesseract 5.5 vs. production pipeline) onto larger frozen, stratified dev and held-out subsets covering diverse document types, scripts, densities, historical scans, and complex layouts.
- **Metrics:** Character/word edit distance, detection coverage, numerical accuracy and false-number rates, bbox validity, empty prediction rate, cold/warm latency, peak process-tree RAM, and runtime/model installation footprint (CPU-only).
- **Decision Gate:** Only build a bounded experimental OCR provider (preserving subprocess isolation, deadlines, memory limits, provenance, and numeric uncertainty warnings) if per-document distributions confirm broad gains beyond single-page outliers and CPU resource budgets remain practical. Do not replace the production default until integrated end-to-end validation passes.

### Priority B: Independent Deterministic Layout and Reading-Order Reconstruction

- **Goal:** Audit and replace fragile fixed-point heuristics in `src/extract/text.mjs` (`buildTextLines`, `buildHorizontalTextBlocks`, `orderBlocks`) that fragment multicolumn prose, misorder 3+ column and mixed spanning/column layouts, and break on tiny-text or large-page coordinate scales.
- **Research Inputs:** Actual source implementations of OpenDataLoader (`XYCutPlusPlusSorter`), LiteParse, EdgeParse, pdfplumber, jztan/pdf-mcp, and recursive XY-Cut literature.
- **Decision Gate:** Separate segmentation/reading-order quality from OCR quality by evaluating on identical native spans and geometry across frozen dev and held-out splits (olmOCR `multi_column`, `long_tiny_text`, `headers_footers`; OmniDocBench reading-order). Promote into production only when held-out splits show clear gains with zero regressions across all 122 repository tests and negative controls.

### Priority C: Table Reconstruction and Content Preservation

- **Goal:** Diagnose why 428/485 annotated OmniDocBench table segments on nonempty pages were unmatched and why olmOCR `tables` scored 29.7%. Separate table detection misses, text assignment errors, missing body rows, header errors, false positives, serialization mismatches, and OCR errors.
- **Decision Gate:** Preserve all recognized text when structural inference is uncertain; retain verified native financial/banded/tagged table fidelity; adopt geometric or lightweight structural improvements only with held-out TEDS / olmOCR table gains and zero negative-control regressions.

### Priority D: Unbiased Comparative MCP Retrieval Evaluation

- **Goal:** Expand the FinanceBench retrieval harness (`scripts/benchmark-mcp-retrieval.mjs`) beyond the 3-question pilot and 6 manually reformulated queries using frozen, independently authored queries and evidence labels.
- **Metrics:** Evidence recall@k, citation and bbox correctness, numerical fidelity, wire/excerpt token budgets, failure rates, latency, and peak RAM against jztan/pdf-mcp and transparent baselines.
- **Decision Gate:** Do not claim official end-to-end QA benchmark results from retrieval-only runs; defer full agentic QA loops until core extraction and layout bottlenecks are materially reduced.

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
