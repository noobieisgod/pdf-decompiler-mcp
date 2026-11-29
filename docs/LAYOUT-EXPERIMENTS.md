# Layout, false-table, and Markdown escaping experiments

These experiments follow the [official extraction baseline](EXTRACTION-BASELINE.md). They separate deterministic native layout and table inference from OCR recognition using identical PDF.js spans and geometry.

## Root-cause audit of nonempty olmOCR-Bench failures

Auditing all 1,403 archived baseline predictions (`4d342e4f9f5696a87362e584b9dc2f95a96aa9e6`) exposed a widespread native false-table failure across non-table splits:

| Split | Pages | Empty | Pages with tables | Majority-table pages | 8+ column tables | Sparse tables (≥50% empty cells) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `multi_column` | 231 | 5 | 196 (85%) | 119 (52%) | 109 | 129 (56%) |
| `long_tiny_text` | 62 | 3 | 38 (61%) | 34 (55%) | 30 | 30 (48%) |
| `headers_footers` | 266 | 4 | 163 (61%) | 80 (30%) | 71 | 73 (27%) |
| `arxiv_math` | 522 | 25 | 486 (93%) | 325 (62%) | 457 | 415 (80%) |
| `tables` | 188 | 8 | 143 (76%) | 78 (41%) | 54 | 42 |

Three interacting mechanisms caused these failures:

1. **Unmerged word-level spans in `src/extract/tables.mjs`:** `buildRowInfo` clustered raw PDF.js `item.x` starts without merging horizontally contiguous inter-word spans first. Justified or multi-span prose lines produced 10–50 sparse "table columns," while `hasTwoProseLanes` only handled two uncrossed lanes ending in sentence punctuation.
2. **Pre-segmentation paragraph merging and 2-column-only ordering in `src/extract/text.mjs`:** `buildHorizontalTextBlocks` merged lines before separating columns (fragmenting multicolumn lines into single-line blocks), used unscaled fixed-point tolerances (`4pt` row height, `18pt` column gutter), and supported only a single left-edge x-gap while pushing mid-page spanning elements after both columns.
3. **Over-escaped prose in `src/markdown/serializer.mjs`:** `escapeInline` ran `escapeHtml` before regex backslash escaping, double-escaping apostrophes (`'` -> `&#39;` -> `&\#39;`, invalid HTML/Markdown) and escaping ordinary parentheses `( )`, quotes `" '`, and `&` in prose even though `<`, `>`, `[`, `]`, `` ` ``, `\`, and line-start block triggers already neutralize HTML and Markdown link/image injection.

## Competitor implementation review

Actual source implementations were inspected at pinned revisions before prototyping:

- **OpenDataLoader PDF** (`XYCutPlusPlusSorter.java` at `673378bcff8cb65b459e0175460f734d913d69cc`): recursive projection-based XY-Cut over actual bounding-box edge gaps (`left - prevRight`, `top - prevBottom`), narrow-outlier exclusion (`<10%` region width), and column-continuation guards preventing aligned paragraph gaps inside columns from slicing horizontally across columns.
- **jztan `pdf-mcp==3.8.0`** (`backend/columns.py`, `backend/text.py`, `backend/tables.py`): font-scaled baseline/paragraph tolerances, projection-coverage gutter detection (`GUTTER_MIN_COVERAGE = 0.80`), and explicit guards against text-derived fallback tables shredding prose into pseudo-columns.

## Frozen dev and blind held-out ablation

Two disjoint 90-PDF stratified splits were frozen from pinned olmOCR-Bench (`54a96a6fb6a2bd3b297e59869491db4d3625b711`) by ascending SHA-256 of `layout-eval-v1/<pdf>` (30 `multi_column`, 20 `long_tiny_text`, 20 `headers_footers`, 20 `tables` each):

- Development manifest SHA-256: `9e9d9437f37a5f5411d71835600372573ddb44d8d522fe41b93ac302427664e2` (447 tests; 82 native / 8 non-native pages).
- Blind held-out manifest SHA-256: `938b72ceb35d9b13b1bb0c86856c52450ed6a0e3a308a2db4e2800badeb23b47` (421 tests; 77 native / 13 non-native pages; never inspected during development).

All arms used identical PDF.js native spans and geometry (and kept identical baseline outputs on OCR/empty pages) and were scored by the unmodified pinned olmOCR evaluator (`f7cfe4c22098b154c76b6ec950d1c0a464eecf8d`).

### Development split (90 PDFs, 447 tests)

| Arm | `multi_column` | `long_tiny_text` | `tables` | `headers_footers` | Micro | Macro |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Arm 0: Baseline (`8c5cc88`) | 15.2% (17/112) | 12.7% (21/165) | 30.9% (34/110) | 56.7% (34/60) | 23.7% | 28.9% |
| Arm 1: Tables fix only | 25.9% (29/112) | 22.4% (37/165) | 35.5% (39/110) | 55.0% (33/60) | 30.9% | 34.7% |
| Arm 2b: XY-Cut++ only | 21.4% (24/112) | 12.7% (21/165) | 30.9% (34/110) | 51.7% (31/60) | 24.6% | 29.2% |
| Arm 2: Tables + XY-Cut++ | 52.7% (59/112) | 51.5% (85/165) | 35.5% (39/110) | 50.0% (30/60) | 47.7% | 47.4% |
| Production integration (with safe MD + drop-cap fix) | **71.4%** (80/112) | **53.9%** (89/165) | **34.5%** (38/110) | 51.7% (31/60) | **53.2%** | **52.9%** |

### Blind held-out split (90 unseen PDFs, 421 tests)

| Arm | `multi_column` | `long_tiny_text` | `tables` | `headers_footers` | Micro | Macro |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Arm 0: Baseline (`8c5cc88`) | 21.4% (27/126) | 16.5% (21/127) | 38.5% (40/104) | 42.2% (27/64) | 27.3% | 29.7% |
| Arm 1: Tables fix only | 30.2% (38/126) | 26.8% (34/127) | 37.5% (39/104) | 37.5% (24/64) | 32.1% | 33.0% |
| Arm 2b: XY-Cut++ only | 23.8% (30/126) | 16.5% (21/127) | 38.5% (40/104) | 37.5% (24/64) | 27.3% | 29.1% |
| Arm 2: Tables + XY-Cut++ | 46.0% (58/126) | 45.7% (58/127) | 37.5% (39/104) | 34.4% (22/64) | 42.0% | 40.9% |
| Production integration (with safe MD + drop-cap fix) | **57.9%** (73/126) | **47.2%** (60/127) | **39.4%** (41/104) | 31.2% (20/64) | **46.1%** | **44.0%** |

## Key findings and trade-offs

- **Strong interaction effect:** XY-Cut++ alone produced minimal gains (`21.4% -> 23.8%` held-out `multi_column`) because false tables swallowed 25/30 held-out `multi_column` pages before `buildTextBlocks` ran. Combining intra-row visual chunking and sparse/multi-column prose rejection with recursive XY-Cut++ unlocked the full gain (`21.4% -> 46.0%` held-out `multi_column`; `16.5% -> 45.7%` held-out `long_tiny_text`), and fixing double-escaped Markdown prose added another `+11.9 pp` on held-out `multi_column` (`-> 57.9%`).
- **False-table reduction:** Pages with tables on held-out `multi_column` dropped from 25/30 (75 tables) to 8/30 (19 tables), and on held-out `long_tiny_text` from 11/20 to 3/20, while held-out `tables` edged up from `38.5%` to `39.4%`.
- **Expected `headers_footers` trade-off:** `headers_footers` tests `ABSENT` on single-page PDFs. Because `headers-footers.mjs` intentionally requires `HF_MIN_PAGES = 2`, single-page headers are preserved; earlier baseline runs accidentally "passed" some `ABSENT` checks only when fake table pipes corrupted the running header text. Single-page header deletion was deliberately NOT added.
- **Drop-cap / giant-numeral safeguard:** Real-world validation on TSMC's 2024 Annual Report (page 3 TOC) caught a subtle row-grouping edge case where a giant section numeral (`70pt` tall) swallowed adjacent stacked `9pt` lines as "subscripts." Guarding row membership against horizontal overlap on distinct baselines and capping small-script attachment resolved this and improved `multi_column` further.
- **Cache invalidation:** `EXTRACTION_REVISION` bumped `31 -> 32` (`src/model/canonical.mjs`) and `MARKDOWN_SERIALIZER_REVISION` bumped `2 -> 3` (`src/markdown/serializer.mjs`).

## Open limitations

- `tables` remains at `34.5%` dev / `39.4%` held-out (`no_table_found` and `cell_not_found` dominate); Priority C table reconstruction (ruled/booktabs vector lines, header recovery, and OmniDocBench scanned tables) remains a major opportunity.
- `long_tiny_text` non-native/OCR pages (6/20 dev, 9/20 held-out) and OmniDocBench recognition quality remain gated by Priority A (modern local OCR evaluation).
- Full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench re-runs have not yet been executed on revision 32; these subset results do not constitute updated full-benchmark claims.
