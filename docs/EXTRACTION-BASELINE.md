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

Freeze a stratified printed, historical, handwritten, and graphical control set before testing region-level recovery of rejected OCR. Compare a recognition-only change, a routing-only change, and acceptance changes separately. Preserve confidence, source boxes and visual evidence while evaluating questionable numbers. The single memory-limit page needs a focused investigation with the same cap. The results support continued development. Release and competitive retrieval claims remain unvalidated.
