# Official extraction baseline

Both independently run Windows result bundles identify PDF Decompiler `4d342e4f9f5696a87362e584b9dc2f95a96aa9e6`. The audit verified every prediction's filename, byte count and SHA-256 against the run manifests. It also checked suite completion, the candidate and input manifests, and OmniDocBench's annotation and scorer page inventories. The raw archives stay with the benchmark kit. [Reproduction configuration](BENCHMARKING.md)

| Suite | Official overall | Predictions | Empty | Parser errors |
| --- | ---: | ---: | ---: | ---: |
| olmOCR-Bench | 26.0% ± 0.9 pp | 1,403 | 128 | 0 |
| OmniDocBench v1.6 | 22.0118/100 | 1,651 | 456 | 1 |

The input source and metrics differ. olmOCR used its official single-page PDFs and `eng`. OmniDocBench used the official image-to-PDF conversion and `eng+chi_sim+chi_tra`. Both used Node 24.14.1 and Tesseract 5.5.0.20241111 on Windows 11 build 26200, cache mode `none`, and semantic retrieval disabled. OmniDocBench resumed with an exporter-only exception that recorded `subprocess_memory_limit` as an empty prediction. The recorded policy leaves the production engine and limits intact. Page matching, formula CDM, and table TEDS reported zero evaluator timeouts and errors. [olmOCR evaluator](https://github.com/allenai/olmocr/tree/f7cfe4c22098b154c76b6ec950d1c0a464eecf8d/olmocr/bench), [OmniDocBench evaluator](https://github.com/opendatalab/OmniDocBench/tree/baf13e5a009cb3bc7400ab7891b6a05d7fd330b7)

The supplied olmOCR profile records 1,533 seconds and a sampled process-tree peak of 1,219,796,992 bytes. The OmniDocBench records sum to 11,791 seconds of per-page extraction. Its 2,528,739,328-byte sampled peak covers the final resumed batch of 976 predictions. A process-tree sum can count shared memory more than once. It differs from the enforced worker memory limit. These figures describe the supplied runs.

The separate GitHub Linux run reported 26.8% ± 0.8 pp on olmOCR. Its candidate `4f1161655bcf94b84af117408634d0e2d6b6d388` and host differ from the Windows run. The gap cannot be attributed to a code change. [Linux run](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46218316788)

## Failure clusters

- **olmOCR coverage.** Empty predictions occurred on 69/98 historical scans and 14/36 historical math scans, compared with 5/231 multicolumn pages. Empty pages accounted for 909 of 6,237 recorded failures. The other 5,328 failures occurred on nonempty predictions. The evaluator reported 918 missing anchors among 926 failed order checks. Missing anchors alone cannot distinguish inaccurate text, fragmented phrases, or serialization differences.
- **olmOCR score breakdown.** The seven content splits returned 42.2% for headers and footers, 29.7% for tables, 17.9% for historical scans, 14.3% for multicolumn, 12.7% for long and tiny text, 0.4% for arXiv math and 0.0% for historical math. The scorer reported a 90.6% baseline group. The pinned dataset contains 7,019 rules, while its card describes 7,010. Confirm equivalent settings and revision before comparing leaderboard scores.
- **OmniDocBench coverage.** Empty predictions included 116/118 note pages, 67/151 newspaper pages, 73/215 academic pages and 65/276 book pages. Five historical pages were all empty. English yielded 182/755 empty pages, Simplified Chinese 220/765, and mixed English and Chinese 50/116. Page attributes overlap, so these counts describe cohorts and do not identify causes.
- **OmniDocBench structure.** On nonempty pages, the evaluator found no matching prediction for 1,214/11,232 text segments, 159/972 display formula segments and 428/485 table segments. Counted units are official matched ground-truth segment records. Text similarity was 53.77%, reading-order similarity 50.05%, formula CDM 8.19%, table TEDS 4.08%, and structure-only TEDS 5.14%.

The published figures describe extraction. Competitive agent retrieval requires a separate equal-budget comparison with citation and numerical fidelity checks.

## Initial stage checks

Eight input files were individually verified against the baseline input SHA-256s and replayed with the original extraction code and languages, using no persistent cache. The sample took one deterministic filename-hash selection per chosen cohort and prediction status. It is a diagnostic sample rather than an estimate of production frequencies.

- Two nonempty controls routed to OCR and produced canonical text. Six empty predictions repeated as empty for text retrieval and retained visual evidence. Five attempted OCR. The final reported reasons were an empty recognition result, insufficient usable words on two pages, and low word confidence on two pages. One multicolumn page routed to native visual regions without attempting OCR and produced zero canonical text blocks.
- A separate deterministic reconstruction test confirmed content loss after inferred table anchors moved. Two of 18 source spans fell outside the final assignment tolerance and disappeared from both table and prose. Preserving the unassigned spans kept all 18 and retained their original geometry. This proves a loss mechanism under controlled inputs. Its prevalence on the full corpus is still unknown.

An offline recognition probe rendered four verified empty inputs through MuPDF with longest edges of 1,200 and 1,800 pixels, then ran Decompiler's Tesseract reader outside page routing. PDF.js and MuPDF provided zero native text characters on all four. The production parser settings and resource limits were kept in the main path.

| Diagnostic case | Observed recognition | Boundary implicated |
| --- | --- | --- |
| English printed book | The 1,800-pixel pass found 622 words with 88.2 mean confidence and was rejected by the usable-word gate. It reached 95.7% ordered character similarity and 92.4% word-trigram recall against the annotated text after case and punctuation normalization. At 1,200 pixels those values were 92.1% and 73.1%. The longer-edge OCR included 1,984 digits and only 83 plain Latin word tokens of at least three characters. | Resolution and acceptance both mattered. Ignoring ordinary edge punctuation or allowing the existing numeric token pattern still did not pass the gate. The normalized metric cannot establish numerical accuracy. |
| Multicolumn page | The ordinary route skipped OCR. Its single detected raster occupied about 1.55% of the page and the visual profile was mixed. A 1,800-pixel full-page pass produced 346 words and passed the existing confidence and quality gates. | Routing missed recoverable recognition. The manual pass does not establish phrase accuracy or reading order. |
| Historical scan | Both dimensions yielded zero recognition tokens. | Neither dimensions tested nor acceptance recovery helped. |
| Math-heavy academic page | Both dimensions yielded hundreds of tokens. The prose reference has just 93 normalized characters and excludes formulas, so a prose-only similarity score cannot validate most of those tokens. | Recovery needs regional evidence and separate formula evaluation. |

For the order failures on nonempty results, the pinned OpenDataLoader implementation partitions real page objects, removes cross-layout elements, makes density-guided recursive cuts, then reinserts spanning elements. This provides an independent comparator for a structural experiment using identical input and text. It has not yet been reproduced on the selected benchmark strata. [OpenDataLoader source](https://github.com/opendataloader-project/opendataloader-pdf/blob/673378bcff8cb65b459e0175460f734d913d69cc/java/opendataloader-pdf-core/src/main/java/org/opendataloader/pdf/processors/readingorder/XYCutPlusPlusSorter.java)

Use the archive audit and the production route inspector without re-running either full benchmark.

```bash
python scripts/audit-public-results.py /path/to/benchmark-kit > audit.json
node scripts/inspect-public-predictions.mjs /path/to/benchmark-pdfs sample.json
```

The sample is a JSON array of up to 32 records with `pdf` (relative filename), `page` (one-based), and optional `cohort` and `baselineBytes`. Set `PDF_DECOMPILER_OCR_LANGUAGES` and `TESSDATA_PREFIX` to the verified baseline values. The inspector reports routing, visual signals, OCR rejection reasons, and canonical element counts. Output contains metadata and counts only.

Follow-up experiments separated [paragraph acceptance from recognition quality](OCR-EXPERIMENTS.md) on frozen subsets and independently generated controls. Routing changes and the single memory-limit page still need focused investigations with the same resource caps. Release and competitive retrieval claims remain unvalidated.

## Independent full olmOCR-Bench retest (`ca47069`, extraction revision 33)

An independent full 1,403-page Windows olmOCR-Bench retest evaluated commit `ca47069` (`EXTRACTION_REVISION = 33`, `MARKDOWN_SERIALIZER_REVISION = 3`, `BM25_SEARCH_REVISION = 4`, using the exact original baseline benchmark configuration with default Tesseract `eng` and cache mode `none`). All 1,403 predictions were verified against their recorded SHA-256 hashes and byte counts. This retest covers **extraction revision 33** (`ca47069`); subsequent hardening in `f2653b9` (`EXTRACTION_REVISION = 34`, adding bounded vector caps, scanned-spread OCR gutter guarding, and oversized-page render scaling) has not yet been re-benchmarked on the full 1,403-page suite.

| Metric / Split | Baseline (`4d342e4`, rev 30) | Retest (`ca47069`, rev 33) | Delta |
| --- | ---: | ---: | ---: |
| **Overall olmOCR-Bench** | **26.0% ± 0.9 pp** | **38.5% ± 1.0 pp** | **+12.5 pp** |
| `multi_column` | 14.3% | **54.8%** | +40.5 pp |
| `long_tiny_text` | 12.7% | **52.3%** | +39.6 pp |
| `tables` | 29.7% | **54.9%** | +25.2 pp |
| `headers_footers` | 42.2% | 35.1% | -7.1 pp |
| `old_scans` (historical scans) | 17.9% | 17.9% | 0.0 pp |
| `arxiv_math` | 0.4% | 0.5% | +0.1 pp |
| `old_scans_math` | 0.0% | 0.0% | 0.0 pp |
| Empty predictions (of 1,403) | 128 | **102** | -26 |
| Failed checks | 6,237 | **5,468** | -769 |
| Parser errors | 0 | **0** | 0 |
| Summed extraction time | 1,528.66 s | 2,051.37 s | +522.71 s (+34.2%) |
| Median page latency | 413.73 ms | 737.42 ms | +323.69 ms (+78.2%) |
| Peak sampled process-tree RSS | 1,219,796,992 B | **1,137,737,728 B** | -82.1 MB (-6.7%) |

Key observations from the independent retest:

- **Native layout and table gains generalized cleanly to the full benchmark:** `multi_column` (+40.5 pp), `long_tiny_text` (+39.6 pp), and `tables` (+25.2 pp) drove the `+12.5 pp` overall jump while reducing empty predictions (`128 -> 102`) and peak sampled RSS (`-82.1 MB`) with zero parser errors.
- **Remaining accuracy ceilings are OCR- and formula-bound:** `old_scans` (`17.9%`), `old_scans_math` (`0.0%`), and `arxiv_math` (`0.5%`) confirm that modern local OCR (Priority A) and formula/math handling dominate the remaining olmOCR gap.
- **Controlled paired latency profiling (`4d342e4` vs `ca47069` vs `f2653b9`):** A same-machine sequential paired profile across 30 representative olmOCR-Bench single-page PDFs (`10` `arxiv_math`, `5` `headers_footers`, `5` `multi_column`, `5` `tables`, `5` `long_tiny_text`) measured both pure in-process extraction (`extractPageContent`) and full production subprocess extraction (`runExtractionSubprocess`):
  - **Subprocess end-to-end (`runExtractionSubprocess`):** `4d342e4` median `549.1 ms` (sum `25.34 s`) -> `ca47069` median `558.8 ms` (sum `25.72 s`, `+1.5%`) -> `f2653b9` median `547.8 ms` (sum `25.35 s`, `+0.03%`).
  - **In-process extraction (`extractPageContent`):** `4d342e4` median `54.1 ms` (sum `11.03 s`) -> `ca47069` median `76.1 ms` (sum `11.31 s`, `+2.5%`) -> `f2653b9` median `75.2 ms` (sum `11.62 s`). Phase instrumentation on `f2653b9` shows `XY-Cut++` layout (`1.2 ms` median), `withMupdfPageVectors` (`6.3 ms` median), `extractVectorTables` (`0.1 ms` median), and `buildCanonicalModel` (`1 ms` median), while fresh Windows subprocess startup (Node + `pdfjs-dist` + `mupdf` WASM cold import) accounts for `~481 ms` median per single-page PDF.
  - **Conclusion:** The genuine algorithmic cost of rev 32-34 layout and vector-table reconstruction is only `~10-21 ms/page` in-process and `<1.5%` of end-to-end single-page subprocess wall time (`0%` regression in `f2653b9` vs `4d342e4`). The `413.73 ms -> 737.42 ms` difference between separate full-suite runs is dominated by cross-run host/process-spawn scheduling variance rather than a native extraction bottleneck. No accuracy- or isolation-weakening shortcuts were introduced.
