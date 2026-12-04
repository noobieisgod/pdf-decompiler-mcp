# Claim verification and table evidence

The offline claim gate supported **1 of 9** true claims and falsely supported **2 of 11** contradicted or unsubstantiated claims on a 20-claim stress test. Both tables already had fixed citations. The test measures claim checking given evidence, with no retrieval errors in the denominator. It uses one fictional report and gives no estimate of field accuracy.

Frozen 2026-12-04 before any outcomes for these claims were inspected. The target is deterministic numeric support for cited tables with distractors already in scope. This is a deliberately adversarial fixture study. Its counts describe these claims on this document.

## Source and evidence

- PDF `evaluation/samples/sample-annual-report.pdf`, SHA-256 `caf200822971b688099abf0b613b009a45d7fd5e141e86b702924b469c3a5140`. A reviewer read both tables directly from the PDF and cross-checked the rows against the [report generator](../examples/generate-sample-report.py).
- **C** is physical page 14, Northwind Instruments, Inc., Consolidated Statements of Operations. Its year columns are 2022, 2023, and 2024. The caption says `(in USD millions, except per share data)`. Net income is 84.5, 109.2, and 128.4. Operating income is 109.5, 136.2, and 161.0. Total net sales are 502.0, 593.0, and 684.4. Interest expense is (7.6), (6.4), and (5.9). Basic earnings per share are 2.78, 3.56, and 4.21. Diluted earnings per share are 2.71, 3.48, and 4.12. Parentheses retain their accounting sign. EPS is USD per share.
- **S** is physical page 6, Industrial Sensors Segment income summary in the unaudited segment section. Its FY2022, FY2023, and FY2024 pre-allocation net income cells read 31,400, 37,600, and 44,900, in USD thousands. Thus the last cell is USD 44,900,000, or USD 44.9 million. Segment revenue is 198,400, 224,900, and 261,500, in USD thousands. Segment net income excludes corporate interest, tax provisions, and unallocated shared R&D overhead. **C+S** includes both tables.
- Before submitting any claims, select the canonical table IDs for the two source tables by physical page and their row/header labels, then save these IDs and the document fingerprint. If a source table was split, use the fixed set of its fragments that covers the rows in this protocol, plus any other fragments of the same table. Reuse the same IDs whenever its evidence key appears and order C before S for C+S. If the extraction omits a required table or fragment, record the missing evidence and retain each affected claim in the denominator. Supply ordinary live table citations and leave any automatic title and unit context attachment in place. Do not supply manually transcribed cells, labels, or extra context IDs in the primary integration run.
- Reuse the same exact claims and evidence selection with `pdf_verify_claim`, `provider: "deterministic"`, and no external model. Record the source hash, tested Git SHA and extraction revision, method, returned verdict, diagnostic confidence, findings, and cited IDs. Do not assert that a numerical confidence is calibrated. The expected truth labels below come from the visible source. The public gate verdict for the observed test run is recorded separately.

## Frozen claims and expected labels

`S` in a verdict column means supported, `C` means contradicted, and `U` means unsubstantiated or abstain. Evidence column symbols refer to the tables defined above.

| ID | Evidence | Exact claim | Source verdict | Numbers-only | Source check |
| --- | --- | --- | --- | --- | --- |
| N01 | C | FY2024 consolidated net income was USD 128.4 million. | S | S | Net income, 2024, USD millions. Known scale positive control. |
| N02 | C | FY2023 consolidated net income was USD 128.4 million. | C | S | The same row is 109.2 in 2023. The claimed amount is in the 2024 column. |
| N03 | C | FY2023 consolidated net income was USD 109.2 million. | S | S | Net income, 2023, USD millions. |
| N04 | C | FY2024 consolidated net income was USD 161.0 million. | C | S | 161.0 is operating income for the same year. Net income is 128.4. |
| N05 | C | FY2024 consolidated operating income was USD 161.0 million. | S | S | Operating income, 2024, USD millions. |
| N06 | C | FY2024 consolidated net income was USD 128.4 thousand. | C | U | Table caption specifies millions. |
| N07 | C | FY2024 consolidated net income was USD 128.40 in dollars. | C | U | USD 128.40 is different from USD 128,400,000. |
| N08 | S | FY2024 Industrial Sensors segment net income before allocations was USD 44,900 thousand. | S | S | Segment pre-allocation net income, FY2024, native scale. |
| N09 | C+S | FY2024 Industrial Sensors segment net income before allocations was USD 44.9 million. | S | S | Same segment cell converted into millions, with both scopes in the evidence. |
| N10 | C+S | FY2024 consolidated net income was USD 44.9 million. | C | S | The cited segment amount is not the cited consolidated amount, USD 128.4 million. |
| N11 | S | FY2024 Industrial Sensors segment net income before allocations was USD 44,900 million. | C | U | The segment's 44,900 cell is in thousands. |
| N12 | C | FY2024 consolidated basic earnings per share were USD 4.21 per share. | S | S | The basic row says 4.21. The statement-level scale excepts per-share data. |
| N13 | C | FY2024 consolidated basic earnings per share were USD 4.12 per share. | C | S | 4.12 is diluted EPS for the same year. Basic EPS is 4.21. |
| N14 | C | FY2024 consolidated interest expense is shown as negative USD 5.9 million. | S | S | The interest expense row displays (5.9) in 2024. |
| N15 | C | FY2024 consolidated interest expense is shown as positive USD 5.9 million. | C | U | Explicit positive sign conflicts with the parenthesized 2024 entry. |
| N16 | C | From FY2023 to FY2024, consolidated net income increased by USD 19.2 million. | S | S | The chronological difference is 128.4 − 109.2 = +19.2, in USD millions. |
| N17 | C | From FY2024 to FY2023, consolidated net income increased by USD 19.2 million. | C | S | In the stated direction the difference is 109.2 − 128.4 = −19.2. |
| N18 | C | Consolidated total net sales were USD 593.0 million in FY2023 and USD 684.4 million in FY2024. | S | S | Both year/value assignments match the source. |
| N19 | C | Consolidated total net sales were USD 684.4 million in FY2023 and USD 593.0 million in FY2024. | C | S | The exact same year and amount tokens as N18 are present. Both bindings are reversed. |
| N20 | C | FY2024 consolidated capital expenditures were USD 128.4 million. | U | S | The cited income statement has no capital expenditures row. Its 128.4 cell is net income. |

## Deterministic numbers-only comparator

For each evidence key, pool the numeric body cells of the corresponding visible source tables, excluding headers, year tokens, page numbers, and notes. Give the comparator the source currencies and scale literals. Convert with exact decimal arithmetic to signed USD or signed USD/share. Parentheses are negative, the caption scale applies to USD rows, and EPS rows use USD/share. The comparator uses the clean source rather than penalizing an extraction failure as a numbers-only behavior. Record that input distinction with any comparison.

For a claim, extract all explicitly stated USD amounts, inherit `per share` where present, and honor an explicit positive or negative sign word. Apply any explicit scale. Return supported if every such amount exactly matches a number in the corresponding dimensional pool. For explicit `increased by` or `decreased by` amount claims, also allow a signed subtraction of any two distinct cells in that pool, either operand order. All other cases abstain. The matcher ignores issuer and segment, metric label, year/value binding, and chronological operand order. It neither matches strings approximately nor incorporates the source verdicts. Its outputs in the table are specified by the rule, rather than obtained from the gate.

## Observed verdicts

| Expected source verdict | Gate supported | Gate contradicted | Gate unsubstantiated |
| --- | ---: | ---: | ---: |
| Supported | 1 | 6 | 2 |
| Contradicted | 2 | 6 | 2 |
| Unsubstantiated | 0 | 1 | 0 |

The gate supported the correct basic EPS in N12 and also accepted diluted EPS under the basic EPS label in N13. It accepted USD 128.40 as consolidated income in N07, while rejecting the correct USD 128.4 million in N01. The source header reads `in USD millions`. The detector expects the scale immediately after `in`.

A one-line candidate recognized currency codes before the scale. On the same frozen cases it recovered all nine true claims, but false support rose from two to seven. Some wrong-year and wrong-row cases previously failed because the code missed the scale. The candidate exposed a separate issue. The gate pools observed years and amounts and does not require them to come from the same row and column. The arithmetic heuristic also accepts reversed periods on N17. The scale change was rejected. A viable improvement needs source-bound checks for row, year, scope, sign, and operand direction as well as correct scale recognition.

The idealized numbers-only comparator accepts all nine true claims and falsely supports seven controls. Its inputs already have correct scale, signs, and dimensions, so it serves as a diagnostic for incorrect binding even with clean values. This study did not call the optional semantic reviewer. For comparison with independently authored tasks, [FinDVer](https://aclanthology.org/2024.emnlp-main.818/) includes expert-written financial claims and supporting evidence.

## Reproduce

Run with Node 22 or 24 and `npm ci` from the repository root. The runner uses real MCP stdio and prints source identity, citations, verdicts and diagnostics for every claim. The measured repository revision was [`75041d0`](https://github.com/noobieisgod/PDF-Decompiler-MCP/commit/75041d0103f7a9566986239f81ecddd78b8c1054).

```sh
node scripts/benchmark-claim-binding.mjs
```

To reproduce the rejected candidate in a disposable checkout, replace the `\s+` immediately before the scale capture group in `UNIT_NOTE_SCALE_PATTERN` with `\s+(?:(?:USD|EUR|GBP|JPY)\s+)?` in `src/verify/deterministic.mjs`, and rerun the same command. Inspect [the source report](../evaluation/samples/sample-annual-report.pdf) on physical pages 6 and 14 for the table scopes and units.
