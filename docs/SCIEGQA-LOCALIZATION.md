# Localizing evidence in scientific PDFs

PDF Decompiler's first page citation located **1 of 24** compact evidence regions, compared with **11 of 24** for a PyMuPDF caption-linked baseline. Both plain page-text searches found the annotated page first on **10 of 24** papers. Choosing an image region is a separate problem from finding its page. A narrow crop can make the right evidence easier to inspect, but it can also cut off a caption or point to unrelated prose.

## Protocol

The source is [SciEGQA-Bench](https://huggingface.co/datasets/Yuwh07/SciEGQA-Bench/tree/9bdca77), a human-annotated scientific question answering dataset. This evaluation searches an entire specified paper using the benchmark's question. The original [SciEGQA grounding task](https://arxiv.org/html/2511.15090v4#S4.SS2) supplies reference pages, so these results are for a separate retrieval task.

Eligibility was a single physical page and one region labeled `image` by the authors. That label includes some equations and prose-adjacent material. One question per paper was selected by seeded SHA-256 order. The first four eligible papers and the previously seen Mortgage question formed development. The next 24 distinct papers were reserved for evaluation. Two papers exposed in the dataset card preview were excluded. Eligibility, selection, metrics, and comparison code were frozen before inspecting the validation predictions. PDFs, question text, and reference labels come from the author-hosted files.

The comparison used Windows, Node 24, PyMuPDF 1.26.5, and [PDF Decompiler at `75041d0`](https://github.com/noobieisgod/PDF-Decompiler-MCP/commit/75041d0103f7a9566986239f81ecddd78b8c1054), extraction revision 42. Each selector received the same question and full source PDF. The Decompiler stdio server ran with OCR, semantic indexing and persistent caching disabled. Each output had a top-1 region or page. No selector used reference coordinates, page indices, or answers.

| Selector | Input and ranking | Image extent |
| --- | --- | --- |
| Decompiler citation | Native MCP page-granularity full-text search | The first hit's citation box |
| Decompiler page | Same native result | Whole first-hit page |
| PyMuPDF caption-linked region | BM25 over numbered captions associated with embedded images and clusters of drawing paths | Selected graphics and caption |
| PyMuPDF page | Standard BM25 over native page text | Whole first-hit page |

The primary endpoint required the annotated physical page, coverage of at least 80% of the annotated region, and a crop occupying at most 50% of that page. This endpoint compares the two region selectors. Full pages serve as evidence and resolution controls. For a Decompiler advantage, the frozen decision rule also required at least five additional net successes out of 24 and exact paired two-sided McNemar p ≤ .05. Page rank and overlap metrics give zero credit for a wrong page. Rendered outputs used the same PNG renderer and a ceiling of 520,000 pixels. The native MCP crop was saved separately.

## Results

| Selector | Page @1 | Page @5 | Compact evidence | Mean IoU | Median PNG bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Decompiler citation | 10/24 | 20/24 | 1/24 | 0.079 | 88,994 |
| Decompiler page | 10/24 | 20/24 | Full page | 0.083 | 111,552 |
| PyMuPDF caption-linked region | 12/24 | 20/24 | 11/24 | 0.436 | 95,588 |
| PyMuPDF page | 10/24 | 22/24 | Full page | 0.092 | 116,335.5 |

The caption-linked baseline had ten paired compact-evidence wins, Decompiler had zero, both succeeded once, and both missed 13 times (exact p = .001953125). Decompiler's median citation occupied 7.6% of the page among 23 renders; the caption-linked baseline occupied 20.9% among 22 renders. Image sizes are medians over rendered images at nearly equal pixel counts. They measure PNG payload, with no model-token, latency or throughput inference. Decompiler completed all 24 searches. One first result had no crop, and both baseline crop misses returned no region.

The native MCP crop was smaller than the standardized render, with median 36,972 pixels and 24,366 decoded PNG bytes over 23 images. Its median JSON tool result was 34,819 bytes with the inline image. Search results had a median of 6,505 JSON bytes. The masked audit below used standardized renders. Native legibility and end-to-end model context use remain unmeasured.

### Masked source audit

For the first six validation papers, one reviewer determined the required answer components from high-resolution source images before predictions were opened. A separate reviewer transcribed evidence from 24 shuffled cards with selector identity and reference answers withheld. Crops and full pages were visually distinguishable. Two pairs of identical full-page results were matched by image hash. Strict credit required the requested evidence, including the caption or panel link when needed.

| Selector | Complete source evidence | Alternate prose answer |
| --- | ---: | ---: |
| Decompiler citation | 1/6 | 1/6 |
| Decompiler page | 2/6 | 1/6 |
| PyMuPDF caption-linked region | 5/6 | 0/6 |
| PyMuPDF page | 2/6 | 1/6 |

- A geomagnetic storm question asked how two curves were processed. The Decompiler citation displayed the complete Figure 6 caption. That caption named the deflector magnet and solar quiet field variation. The crop supplied the answer even though it did not cover the main plot annotation. [Source paper](https://arxiv.org/abs/2501.00176)
- For [cell migration tracks](https://arxiv.org/abs/2405.17578), Decompiler's crop showed the red Synchro axes and individual tracks. The full page and the caption-linked crop showed the caption that explicitly tied the high-resolution track to panel (c).
- One question was answered correctly by prose on an unannotated page about a plotted labor-market trend. The audit counts the prose support separately because it cannot verify the series visually. A reference page or annotation overlap alone therefore measures something different from answer sufficiency.

The Mortgage case was development. On [the source paper's physical page 8](https://arxiv.org/pdf/2405.09360v2#page=8), Decompiler at revision 42 selects `figure:8:1` with PDF-point `x,y,width,height` of `325.364,54,226.767,133.393`. The plot shows 230,000 and 210,000 in the legend, supporting a difference of 20,000. Its annotation IoU is approximately 0.64. It misses the study's 80% coverage condition because the author annotation extends beyond the plot.

## Reproduce

Use Node 22 or 24 and the repository dependencies. In a separate Python environment for the evaluation only, install `PyMuPDF==1.26.5` and `pypdf==6.10.0`. PyMuPDF is a separately installed evaluation dependency with [its own licensing terms](https://pymupdf.readthedocs.io/en/latest/about.html). Download `SciEGQA_Bench.jsonl` and `PDF.tar` from the pinned author dataset above and place them in `artifacts/sciegqa`. The staging script checks both SHA-256 values and extracts only the pinned sample. No benchmark or source images are redistributed here.

```sh
npm ci
python scripts/benchmark-sciegqa.py stage artifacts/sciegqa/SciEGQA_Bench.jsonl artifacts/sciegqa --archive artifacts/sciegqa/PDF.tar
node scripts/benchmark-sciegqa.mjs artifacts/sciegqa/dev.json artifacts/sciegqa/pdfs artifacts/sciegqa/mcp-dev
python scripts/benchmark-sciegqa.py score artifacts/sciegqa/SciEGQA_Bench.jsonl artifacts/sciegqa --mcp artifacts/sciegqa/mcp-dev
node scripts/benchmark-sciegqa.mjs artifacts/sciegqa/validation.json artifacts/sciegqa/pdfs artifacts/sciegqa/mcp-validation
python scripts/benchmark-sciegqa.py score artifacts/sciegqa/SciEGQA_Bench.jsonl artifacts/sciegqa --split validation --mcp artifacts/sciegqa/mcp-validation
```

`audit-sources --split validation` with the same annotation and output arguments renders the six reference crops and full pages for independent audit. The included [demo report](../evaluation/samples/sample-annual-report.pdf) and [stdio demonstration](../examples/demo-verified-citations.mjs) reproduce the mechanics of getting a source crop without the benchmark download.

## Limits and next tests

This is a small study on single-region questions from scientific PDFs. The strongest result is a failure mode for page-first citation selection. Caption and image pairing has established precedents, including [PDFFigures 2](https://github.com/allenai/pdffigures2). Other studies refine page retrieval to patch crops or evaluate questions across multiple parts of a document. An informative follow-up would compare a caption-linked selector, an explicit evidence abstention, and a compact visual reranker, with held-out cross-page tasks as a separate stratum. [AdaptiveDocRAG](https://aclanthology.org/2026.docinsights-1.5/) · [ViDoRe V3](https://aclanthology.org/2026.acl-long.755/) · [MMLongBench-Doc](https://papers.nips.cc/paper_files/paper/2024/hash/ae0e43289bffea0c1fa34633fc608e92-Abstract-Datasets_and_Benchmarks_Track.html)
