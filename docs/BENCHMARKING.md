# Benchmarking

Run:

```bash
npm run benchmark
```

The command emits machine-readable JSON with the exact Node version, platform, cache and semantic settings, cold and warm open latency, first and repeat search latency, process RSS, cache bytes, response bytes, extraction completion, expected retrieval page, and citation check. The first search includes loading or building its keyword index. The command performs one measured repetition, uses a generated CC0 fixture, and makes no comparative claim.

Any published result must additionally record hardware, operating system build, client and version, model identifier, provider and API path, PDF category, retrieval mode, image delivery, budgets, cache state, repetition count, median and dispersion, peak child memory method, fixture revision, and PDF Decompiler MCP commit.

Comparisons must measure at least tool-result bytes, estimated and provider-reported tokens when available, cold and warm latency, extraction reliability, retrieval precision and recall, table and visual quality, citation correctness, peak memory, and cache use. Do not publish universal cost, quality, or speed claims from one document, one client, or advisory token estimates.

## Real-world corpus

The checked-in [`evaluation`](../evaluation/) corpus supplements synthetic fixtures with two licensed user documents. A third sample, TSMC's 2024 Annual Report, is downloaded from TSMC and checksum verified locally because redistribution is not permitted by the site's terms. The manifest records exact hashes, sizes, page counts, licenses, provenance, and intended feature coverage.

Run `npm run evaluation:verify` to validate the committed samples. Download the heavy report from the official page and save it at the manifest's local path before `npm run test:local-pdfs`. Results must state which samples were present, their actual hashes, the commit, runtime, platform, cache state, and whether Tesseract was available.

## Public document-parsing benchmarks

For the complete Windows baseline and initial failure analysis, see [Official extraction baseline](EXTRACTION-BASELINE.md).

The [OCR search replay](OCR-EXPERIMENTS.md#search-and-citation-replay) checks whether recognized evidence survives Decompiler's layout, citation, and MCP search path. Competitive retrieval is a separate evaluation. The local FinanceBench pilot is pinned to `cc39aeb4afdf33909ee1412188bf89035950c2eb` and freezes one public single-evidence question per question type across three distinct company filings. The document files and locally verified one-based reference pages are staged. Compare the original questions, ranked evidence pages, full tool envelopes, and a common evidence budget. This pilot measures retrieval and has no scored results yet. [FinanceBench dataset and methodology](https://github.com/patronus-ai/financebench/tree/cc39aeb4afdf33909ee1412188bf89035950c2eb)

The public exporter uses Decompiler's isolated parser and text-mode Markdown with full tables, the 32,000 estimated-token request budget, and all continuations. It removes the generated page anchors and element-ID comments. It uses no persistent cache or benchmark annotations. Record the candidate and exporter commit hashes separately when they differ. For comparative runs, keep engine settings and exporter behavior fixed and inspect benchmark labels only after predictions are complete.

### olmOCR-Bench

The pinned snapshot contains 1,403 PDFs and 7,019 annotated rules across seven splits. The evaluator also generates baseline checks. The dataset card describes 7,010 annotated rules. Verify the split and revision used by any external result before treating its score as directly comparable. [Dataset revision](https://huggingface.co/datasets/allenai/olmOCR-bench/tree/54a96a6fb6a2bd3b297e59869491db4d3625b711), [Official evaluator](https://github.com/allenai/olmocr/tree/f7cfe4c22098b154c76b6ec950d1c0a464eecf8d/olmocr/bench)

For quality scoring on GitHub, use `gh workflow run olmocr-bench.yml -f candidate=<commit-sha>`. The workflow publishes the environment and the full split scores. For local evaluation, install Node dependencies using `npm ci`. Use Python 3.12.7 with the following dependencies in an isolated environment. Chromium and the XML parser are required for the official math comparison. [Workflow](../.github/workflows/olmocr-bench.yml)

```bash
python -m pip install huggingface_hub==0.36.0 beautifulsoup4==4.14.3 fuzzysearch==0.8.1 lxml==6.0.2 numpy==2.4.0 pillow==12.1.0 playwright==1.65.2 psutil==7.2.1 pypdf==6.10.0 rapidfuzz==3.14.6 tqdm==4.67.1
python -m playwright install chromium
hf download allenai/olmOCR-bench --repo-type dataset --revision 54a96a6fb6a2bd3b297e59869491db4d3625b711 --local-dir artifacts/olmocr-inputs
git clone https://github.com/allenai/olmocr.git artifacts/olmocr-evaluator
git -C artifacts/olmocr-evaluator checkout --detach f7cfe4c22098b154c76b6ec950d1c0a464eecf8d
python scripts/benchmark-olmocr-inputs.py artifacts/olmocr-inputs/bench_data artifacts/olmocr-score
PDF_DECOMPILER_OCR_LANGUAGES=eng python scripts/benchmark-process.py artifacts/olmocr-export.jsonl node scripts/benchmark-public-export.mjs olmocr artifacts/olmocr-inputs/bench_data/pdfs artifacts/olmocr-score/decompiler
PYTHONPATH=artifacts/olmocr-evaluator python -m olmocr.bench.benchmark --dir artifacts/olmocr-score --candidate decompiler --output_failed artifacts/olmocr-failed.jsonl
```

The export records one prediction per page because it is deterministic. Record the Tesseract version and SHA-256 of the installed `eng.traineddata` file. On Windows, use PowerShell environment assignments for `PDF_DECOMPILER_OCR_LANGUAGES` and `PYTHONPATH`. The staging script normalizes only `pdf` path separators on Windows because the scorer compares them against operating-system-relative paths. It keeps the original PDFs and rule contents. The measure of peak RSS is the maximum sum of the Node process tree's working sets sampled every 50 ms. Shared pages may count more than once, and shorter peaks can be missed.

### OmniDocBench

The opt-in GitHub workflow pins the v1.6 evaluator and the 1,651-page dataset. The selected dataset revision supplies page images. The benchmark wraps them as PDFs with the upstream converter and uses a fixed `eng+chi_sim+chi_tra` OCR configuration for every page. This input measures image-based document parsing with Decompiler. A result from original PDFs containing native text should be identified separately. [Evaluator revision](https://github.com/opendatalab/OmniDocBench/tree/baf13e5a009cb3bc7400ab7891b6a05d7fd330b7), [Dataset revision](https://huggingface.co/datasets/opendatalab/OmniDocBench/tree/aa1ee96d106dbe53d0ae59474d75c6e6d9b53fec)

```bash
gh workflow run omnidocbench.yml -f dataset=demo -f candidate=4f1161655bcf94b84af117408634d0e2d6b6d388
gh workflow run omnidocbench.yml -f dataset=full -f candidate=4f1161655bcf94b84af117408634d0e2d6b6d388
```

The 18-page demo verifies the pipeline. Use the full run for a baseline. The workflow changes the official configuration's paths and worker counts and preserves its match method, timeouts, and metrics, including formula CDM. The report records environment details, per-page prediction sizes, and score artifacts. The optional `profile` input also records wall time and maximum single-process RSS from GNU time. [Workflow](../.github/workflows/omnidocbench.yml)
