# OCR recovery and recognition experiments

These experiments follow the [official extraction baseline](EXTRACTION-BASELINE.md). They separate OCR acceptance from the recognition engine before either changes in production.

## Inputs and comparison

The candidate was `5cee420fa1edbedebc73dabff6bd27b7a7a525a4`. From the pinned OmniDocBench dataset `aa1ee96d106dbe53d0ae59474d75c6e6d9b53fec`, each frozen split chose eight pages before extraction. The strata covered empty books, nonempty books, newspapers, notes, historical documents, academic pages, slides, and magazines. Selection used a deterministic filename hash, excluded the earlier diagnostic examples, and took distinct inferred filename families. The dataset lacks authoritative source-family metadata for some files. A held-out magazine wrapper exceeded the experiment's 16 MiB input limit at 81,956,106 bytes and was excluded from both engines, leaving seven paired held-out pages. The earlier official baseline includes that page.

The manifest SHA-256s are `d0ac033cd66e86ed17f1d1714da388d324475e3fa069e40b5e1f9a1dcd96967f` for development and `c6561cd95c340417e3a74647add010c89bdf09fa6f0998169f370d5f8ea8d500` for held out. The experiment verifies each source PDF against its baseline input digest before rendering. Four independently generated controls cover a blank page, an image-only photograph, a vector-only diagram and a readable raster scan.

Both engines used MuPDF renders of the same pages with an 1,800-pixel longest edge. The Tesseract arm used 5.5.0, `eng+chi_sim+chi_tra`, and one automatic-segmentation pass at the raster's physical DPI. The RapidOCR arm used 3.10.0, PP-OCRv6 small detection and recognition, and the bundled mobile orientation classifier. ONNX Runtime 1.32.0 used its CPU provider with one intra-op and one inter-op thread. Detection's longest-edge cap was 1,800 pixels. The existing 0.5 line confidence threshold was retained. The benchmark probes ran locally with explicit model paths. Performance profiling remains paused. [RapidOCR source](https://github.com/RapidAI/RapidOCR/blob/bd941dae09da793e76c6ba15c7aaf40f8424232a/python/rapidocr/main.py)

Spatial scoring assigned predicted word or line centers to their smallest containing annotated text region. Character edit distance compares case-folded NFKC alphanumeric sequences in each region and sums the edits. Number matching uses multisets inside each region and retains signs, decimal separators and percentage symbols after NFKC normalization. Text outside annotated regions has no ground-truth score. RapidOCR supplies line boxes and Tesseract supplies word boxes. These measurements are an OCR diagnostic, independent of the official end-to-end benchmark. Formula, table structure, reading order between regions, and individual number coordinates require separate checks.

## Acceptance-only experiment

On page-gate rejection, the paragraph variant reused the existing text-quality and confidence gates on each recognized paragraph. The stricter variant also required at least 90 confidence for every digit-bearing word in a retained paragraph. Whole-page passes stayed unchanged. Both variants used the same recognized words and performed no additional OCR.

| Split | Whole-page gate edits | Paragraph gate edits | Stricter paragraph gate edits |
| --- | ---: | ---: | ---: |
| Development | 9,205 | 8,393 | 9,025 |
| Held out | 8,736 | 7,729 | 8,238 |

The paragraph gate added 29 matching numbers out of 40 newly returned numbers on development, and 11 out of 13 on held-out pages. The stricter gate added 4/4 and 2/2, respectively, with substantially less coverage. The sample provides too few numerical checks to establish safety for strict paragraph recovery. Retain the current gates pending stronger recognition and validation.

## Recognition comparison

| Split | Annotated characters | Tesseract edits | PP-OCRv6 edits | Tesseract matching numbers / returned | PP-OCRv6 matching numbers / returned |
| --- | ---: | ---: | ---: | ---: | ---: |
| Development | 13,596 | 7,080 | 1,068 | 96/152 | 211/230 |
| Held out | 11,232 | 7,090 | 1,574 | 76/107 | 185/208 |

The recognition comparison uses Tesseract's raw first pass before its page gate and RapidOCR's recognized lines. The held-out newspaper supplied most of the gains. Excluding that newspaper, held-out edits moved from 1,633 to 1,349. One held-out book regressed from 118 to 123 edits. The three independent no-text controls returned zero spans from both engines. RapidOCR matched the readable-scan anchor `OCR SUCCESS TEXT` in this fixed configuration. All 1,723 RapidOCR output line boxes across the subsets and independent controls stayed within the corresponding page boundaries. The large numeric gains still include mismatches, including 23 of 208 returned numbers on held-out labeled regions.

The packaged model notice assigns Apache-2.0 to the exact ONNX weights and lists the detector, recognizer and classifier SHA-256s. The experiment verified those hashes against the installed assets. Together the three ONNX files occupy 31,749,509 bytes, excluding runtime and dependencies. The recognizer dictionary SHA-256 was `b5f2bfe2bdd9448429e3e82b51c789775d9b42f2403d082b00662eb77e401c5d`. Any eventual distribution needs a separate dependency and model attribution audit. [Model license and attested hashes](https://github.com/RapidAI/RapidOCR/blob/bd941dae09da793e76c6ba15c7aaf40f8424232a/python/MODEL_LICENSES.md)

## Search and citation replay

Seven held-out PDFs were re-extracted with the production isolated worker at `60f92a97193cd6f755be6f2a0038d1edb90661fd`. Four produced neither text blocks nor tables. Two stable controls and a newspaper already produced blocks, so those pages stayed in the baseline arm for every comparison. The newspaper was empty in the archived official run. The replay uses its current extraction result.

On the four empty pages, archived PP-OCRv6 lines were replayed after verifying each input PDF's hash and its page dimensions. The experiment compared retaining individual lines with passing them through Decompiler's `buildTextBlocks`. Both variants went through the same canonical builder and MCP search handler in a process-local generation. Original figures and visual fallback warnings stayed available. The test exercises retrieval after recognition. An integrated recognizer launch and its resource limits still need validation.

The query list was frozen from annotations before replay. Its SHA-256 is `ac5d1d9ef8f877e61f598084d4c4dcaad9ab91619defe2aae12581e7360c12b3`. Each search had a 2,000-estimated-token and 12,000-byte budget. A hit required the phrase or exact normalized number in the snippet of a top-three result. Spatial support required at least 30% of the cited box to overlap the labeled region.

| Arm | Exact phrases in snippets | Phrases with spatial support | Numbers with exact value and spatial support |
| --- | ---: | ---: | ---: |
| Production extraction | 6/20 | 4/20 | 0/4 |
| PP-OCRv6 line replay | 14/20 | 12/20 | 0/4 |
| PP-OCRv6 with Decompiler layout | 17/20 | 15/20 | 0/4 |

All arms returned zero hits on the seven absent queries. Each kept uncertainty warnings on the four empty-source pages. Returned candidate citations used the correct document, generation, and page IDs and stayed inside the page. One source crop was rendered through MCP and fetched as a resource. Its SHA-256 matched. A separate lookup hit a full prose element that exceeded the 2,000-token evidence budget, so snippet retrieval and full element retrieval need separate checks.

This supports a selective recognition path for phrase retrieval. Numeric evidence and large-block retrieval remain open. The next integrated comparison needs bounded recognizer startup and inference, retained line geometry, and an explicit rule for keeping uncertain numbers separate from verified values. Performance profiling remains paused.

## Expanded 40-page stratified evaluation and resource profiling (Priority A gate)

To resolve the small-sample and resource-profiling limitations above, a fresh 40-page stratified OmniDocBench evaluation (20 development + 20 blind held-out, disjoint from all 15 earlier diagnostic pages and excluding files `> 16 MiB`) was frozen across 10 balanced strata (`book_en`, `book_zh`, `newspaper`, `academic_literature`, `PPT2PDF`, `colorful_textbook`, `exam_paper`, `research_report`, `note`, `en_ch_mixed`; 2 pages per stratum per split, distinct inferred document families):

- Development manifest SHA-256: `58d0ce2a93206134a669fb84f17c4a9fc19d2eaa485cb5ddd721d6ceac7984ca` (`omni-dev-20.json`, 20 pages, 26,142 annotated characters).
- Blind held-out manifest SHA-256: `0691b9ba992aa7020097ab0ee737d8ea242f903102032db5d7bec8cdfb70ed76` (`omni-heldout-20.json`, 20 pages, 28,787 annotated characters).

Both arms ran on identical MuPDF page renders (`<= 1,800 px` longest edge, PNG) on Windows 11 (Ryzen 5 7500F CPU-only, 32 GB RAM):

- **Tesseract 5.5.0 raw arm:** `eng+chi_sim+chi_tra`, `--psm 3`, physical raster DPI, per-page subprocess.
- **RapidOCR 3.10.0 + ONNX Runtime 1.32.0 arm:** CPU execution provider (`intra_op_num_threads=1`, `inter_op_num_threads=1`, `Det.limit_side_len=1800`, `Global.text_score=0.5`), 100% offline using the three Apache-2.0 ONNX weights bundled inside `rapidocr==3.10.0` (`PP-OCRv6_det_small.onnx`, `PP-OCRv6_rec_small.onnx`, `ch_ppocr_mobile_v2.0_cls_mobile.onnx`, totaling `31,749,509` bytes; isolated Python venv disk footprint `306.3 MiB`). Peak process-tree RSS was sampled every 25 ms via `psutil`.

### Paired OmniDocBench results (40 pages: 20 dev + 20 blind held-out)

| Split / Arm | Char similarity (micro) | Edits / GT chars | Per-page sim median [p25, p75] (mean) | Numeric matches / pred (P / R / false) | Invalid boxes | Init / p50 / p90 latency | Peak tree RSS |
| --- | ---: | ---: | --- | --- | ---: | --- | ---: |
| **DEV (20)** — Tesseract 5.5 | 45.47% | 14,256 / 26,142 | 0.581 [0.315, 0.767] (0.513) | 206 / 262 (78.6% / 40.9% / 56) | 0 / 7,401 | — / 2,306 ms / 5,854 ms | 182.9 MiB |
| **DEV (20)** — PP-OCRv6 Small | **95.54%** | **1,165 / 26,142** | **0.978 [0.915, 1.000] (0.957)** | **436 / 465 (93.8% / 86.5% / 29)** | **0 / 1,893** | 2,258 ms / 5,374 ms / 15,976 ms | 960.0 MiB |
| **Blind Held-Out (20)** — Tesseract 5.5 | 59.76% | 11,585 / 28,787 | 0.658 [0.433, 0.766] (0.585) | 385 / 492 (78.2% / 58.3% / 107) | 0 / 7,658 | — / 2,786 ms / 6,429 ms | 186.6 MiB |
| **Blind Held-Out (20)** — PP-OCRv6 Small | **93.85%** | **1,771 / 28,787** | **0.965 [0.923, 0.997] (0.885)** | **530 / 565 (93.8% / 80.3% / 35)** | **0 / 1,900** | 1,423 ms / 5,986 ms / 14,666 ms | 960.1 MiB |

- **Per-document win/tie/loss rate:** PP-OCRv6 Small won **20 / 0 / 0** on DEV and **20 / 0 / 0** on blind held-out (**40 / 0 / 0 combined**, outperforming Tesseract on every single page across all 10 strata).
- **Per-stratum blind held-out mean similarity (Tesseract -> PP-OCRv6):** `research_report` `0.556 -> 0.999` (`501 -> 1` edit), `newspaper` `0.453 -> 0.992` (`6,340 -> 97`), `PPT2PDF` `0.701 -> 0.987`, `colorful_textbook` `0.833 -> 0.968`, `en_ch_mixed` `0.528 -> 0.962`, `book_zh` `0.456 -> 0.948`, `academic_literature` `0.628 -> 0.925`, `book_en` `0.823 -> 0.881`, `exam_paper` `0.711 -> 0.875`, `note` `0.157 -> 0.316`.
- **Numeric fidelity:** Across both splits, PP-OCRv6 Small achieved `93.8%` numeric precision (vs. Tesseract `78.2%–78.6%`), doubled numeric recall (`80.3%–86.5%` vs. `40.9%–58.3%`), and cut false numbers by 2×–3× (`29` vs. `56` on DEV; `35` vs. `107` on blind held-out), though 29–35 false numbers remain and require explicit low-confidence numeric warnings in any production integration.

### Official olmOCR-Bench scanned-page check (`olmocr-scans-15.json`)

On 14 scorable scanned olmOCR pages (6 non-native `long_tiny_text` pages from the frozen DEV split + 8 `old_scans` pages, manifest SHA-256 `74a794129f5dc742739f8b9d27a855e6ae4f11c88e9ec83a6f84b2140dc173f9`; the single scanned `tables` entry was skipped due to `tables.jsonl` path naming in the manifest), pairing PP-OCRv6 Small lines with Decompiler's rev 33 XY-Cut++ `buildTextBlocks` was scored with the unmodified official olmOCR evaluator (`f7cfe4c2`):

| Split | Production rev 33 (Tesseract 5.5) | RapidOCR PP-OCRv6 Small + XY-Cut++ |
| --- | ---: | ---: |
| Scanned `long_tiny_text` (71 tests) | 21.1% (15 / 71) | **83.1% (59 / 71, +62.0 pp)** |
| `old_scans` (42 tests) | 7.1% (3 / 42) | **9.5% (4 / 42)** |

### Priority A decision-gate verdict

The Priority A evaluation gate **PASSES** for designing a **bounded, opt-in experimental local OCR provider (`ocrEngine: 'rapidocr'`, keeping `'tesseract'` as default)**:

- Broad per-document wins (`40/40` pages across 10 strata), strong blind held-out generalization, 100% valid bounding boxes, lower false-number rate than Tesseract, and `+62.0 pp` on scanned olmOCR `long_tiny_text`.
- **Resource & safety constraints to enforce in integration:** Peak process-tree RSS reached `960 MiB` (within the 2 GiB subprocess cap, but 5× Tesseract's `183–187 MiB`), warm single-thread latency is `5.4–6.0 s/page` (`p90 ~15 s`), and cold init is `1.4–2.3 s`. Any opt-in provider must keep Tesseract as default, require explicit opt-in (`PDF_DECOMPILER_OCR_ENGINE=rapidocr`), run offline in an isolated `python -I` worker reused per extraction session with strict per-page deadlines and `SIGKILL` cleanup, preserve separate cache generation fingerprints, pass blank/photo/vector negative controls with zero hallucinations, and emit explicit `ocr_uncertain_numbers` warnings when digit-bearing lines have confidence `< 0.90`.

## Integrated Bounded Opt-In RapidOCR Provider (`EXTRACTION_REVISION = 35`)

The opt-in RapidOCR provider is now integrated behind `ocrEngine: 'tesseract' | 'rapidocr'` (default `'tesseract'`, CLI flags `--ocr-engine`, `--rapidocr-python`, `--ocr-threads`, env vars `PDF_DECOMPILER_OCR_ENGINE`, `PDF_DECOMPILER_RAPIDOCR_PYTHON`, `PDF_DECOMPILER_OCR_THREADS` bounded to `1..4`, default `2`):

- **Isolation & offline safety:** `src/extract/ocr-rapidocr.mjs` spawns `src/extract/rapidocr-worker.py` under `python -I` with `OMP_NUM_THREADS=1`, `MKL_NUM_THREADS=1`, strict offline paths to bundled Apache-2.0 PP-OCRv6 Small ONNX models (`PP-OCRv6_det_small.onnx`, `PP-OCRv6_rec_small.onnx`, `ch_ppocr_mobile_v2.0_cls_mobile.onnx`), `ensure_ascii=True` JSON-lines stdout (preventing Windows `cp1252` `UnicodeEncodeError` under `-I` isolated mode on CJK/math characters), stderr draining, serialized request queuing across concurrent page chunks, per-page deadlines with `SIGKILL` termination, and deterministic `finally` cleanup in `src/extract/document.mjs`.
- **Cache & schema invariants:** Default `ocrEngine: 'tesseract'` leaves `extractionFingerprint` unchanged; `ocrEngine: 'rapidocr'` gets an isolated cache generation whenever `ocrPolicy !== 'off'`. `diagnostics.ocr` remains strictly limited to `ocr_low_sample_count`, while numeric lines below 90% confidence emit `warnings` with code `ocr_uncertain_numbers`. High-confidence structured/math pages (`validLines >= 3`, `meanConf >= 0.82`, `lowConfRatio <= 0.15`, `alnumRatio >= 0.35`, `repeatedRatio <= 0.30`) pass a guarded fallback when Tesseract's 3-letter prose ratio rejects dense formulas.
- **Thread scaling (10-page `omni-dev-20` check via production `DocumentManager`):** `ocrThreads = 2` reduced end-to-end subprocess median latency by 24% vs `ocrThreads = 1` (`6,055 ms` vs `7,945 ms`).
- **End-to-end production validation (`DocumentManager`, `cacheMode: 'none'`, `ocrThreads: 2`, untruncated `readResource` Markdown & paginated `getPages`):**
  - **Negative controls (`test/ocr-rapidocr.test.mjs`, live run):** `blank.pdf`, `raster-photograph.pdf`, `vector-diagram.pdf`, and `scan-unreadable.pdf` all produced **0 hallucinated OCR blocks**; `scan-readable.pdf` and `image-ocr.pdf` (embedded image-region OCR) both extracted cleanly with `textSource: 'ocr'`.
  - **OmniDocBench `omni-dev-20.json` (20 pages):** `20/20` pages OCR-accepted (`0` empty, `682` blocks, `0` invalid boxes, `6,339 ms` median); full-page median similarity `0.662` vs Tesseract raw `0.591`, numeric recall `0.923` vs `0.468`, numeric precision `0.568` vs `0.375`.
  - **OmniDocBench blind `omni-heldout-20.json` (20 unseen pages):** `20/20` pages OCR-accepted (`0` empty, `782` blocks, `0` invalid boxes, `6,293 ms` median); full-page median similarity `0.639` vs Tesseract raw `0.546` (and micro similarity `0.507` vs standalone unordered RapidOCR `0.407`, `+10.0 pp` from XY-Cut++ reading order), numeric recall `0.870` vs `0.644`.
  - **Official olmOCR-Bench scanned subset (`olmocr-scans-15.json`, untruncated `readResource` Markdown):** `15/15` pages OCR-accepted; scanned `long_tiny_text` reached **85.9% (61 / 71, `+64.8 pp` over Tesseract's 21.1%)**, and `old_scans` reached **9.5% (4 / 42 vs Tesseract's 7.1%)**.
  - **Combined Node + Python process-tree RSS & integrated numeric precision (`omni-heldout-20.json`, rev 35 `e0d797b`, `ocrThreads: 2`, 3,102 `psutil` samples at 50 ms):**
    - **Peak combined process-tree RSS (parent Node + worker Node + RapidOCR Python + monitor):** **`1,124,003,840` bytes (`1,071.9 MiB`, private `1,075.3 MiB`)** — **`976.1 MiB` headroom** safely inside the unchanged `2,048 MiB` (2 GiB) worker memory cap.
    - **Peak extraction worker subtree RSS (worker Node + RapidOCR Python child):** **`963,145,728` bytes (`918.5 MiB`)**; peak individual processes: RapidOCR Python `715.6 MiB`, worker Node `245.8 MiB`, parent Node `90.7 MiB`.
    - **Integrated full-page numeric accuracy (evaluated against combined OmniDocBench text + HTML table ground truth, `1,562` GT numbers; `20/20` OCR accepted, `0` empty, `764` blocks, `2` tables, `0` invalid boxes, `11` pages with `ocr_uncertain_numbers`, `1` page with `ocr_table_numeric_uncertainty`):** Production RapidOCR rev 35 reached **80.41% precision** (`780 / 970` matched, `190` false numbers, **49.94% recall**, **F1 `0.6161`**) vs Tesseract 5.5 raw **71.66% precision** (`483 / 674` matched, `191` false numbers, **30.92% recall**, **F1 `0.4320`**) — recovering `+61%` more true-positive numbers with slightly fewer false numbers (`190` vs `191`). (When compared against text-only GT excluding table HTML, precision is `58.66%` / `401` unmatched numbers because RapidOCR also extracts tabular and display-formula numbers absent from prose-only GT.)
