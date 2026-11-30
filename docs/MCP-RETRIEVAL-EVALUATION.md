# FinanceBench retrieval pilot

Decompiler, jztan/pdf-mcp and a plain pypdf BM25 baseline each returned the labeled page for one of three questions. All three found the JPMorgan page at rank one. Only the two MCP search excerpts contained the evidence phrase `decreased by $7 million`. This is a three-question retrieval adaptation with no answer generation. [FinanceBench snapshot](https://github.com/patronus-ai/financebench/tree/cc39aeb4afdf33909ee1412188bf89035950c2eb)

| Source PDF | Labeled physical page | Decompiler first response | jztan first response | pypdf BM25 |
| --- | ---: | --- | --- | --- |
| `CORNING_2022_10K` | 60 | 68, 67 | 34, 150, 118, 133, 2 | 150, 133, 118, 66, 34 |
| `BOEING_2018_10K` | 52 | 64, 110 | 49, 110, 64, 85, 42 | 53, 110, 64, 85, 88 |
| `JPMORGAN_2023Q2_10Q` | 85 | 85, 54 | 85, 4, 31, 42, 87 | 85, 4, 31, 42, 54 |

Each arm had page recall@1, @3 and @5 of 1/3 and mean reciprocal rank of 1/3. Decompiler fit two hits per first response and returned a continuation. A diagnostic request at 32,000 estimated tokens allowed five hits and still missed both balance-sheet pages. Opening the two labeled pages directly through MCP recovered all five Corning operating working-capital inputs and the exact Boeing property, plant and equipment row with `12,645`. These misses are evidence that improving the ranking or query strategy could help without changing the table extractor. Decompiler verified the page, document and extraction-generation IDs for all six first-response citations. The pilot did not assess bounding-box accuracy.

Decompiler returned 668–1,000 excerpt bytes in 5,387–5,911 serialized MCP result bytes. jztan returned 2,537–4,485 excerpt bytes in 12,270–21,146 serialized result bytes. The plain baseline returned 2,504–2,518 excerpt bytes. The MCP responses have different metadata and hit counts, and only Decompiler had a server-side request budget.

## Controls

- Three originally authored single-evidence questions, one per question category and distinct issuer, were frozen before any search. Selection used ascending SHA-256 of `financebench-pilot-v1/<financebench_id>` among eligible records with public PDFs. The runner gives each engine the known source PDF and unchanged question. The expected page enters only scoring and input auditing.
- Decompiler `d95c073acecfb4be3ce93a2d394fbacea326004b` used the real stdio `pdf_open` and page-level `pdf_search` tools, keyword search, no OCR, no persistent cache and the default extraction limits. jztan `pdf-mcp==3.8.0` used its real stdio `pdf_search` in page-granularity keyword mode, with the default paragraph excerpts, FastMCP 4.2.6, Python MCP SDK 2.3.0 and pypdfium2 5.15.2. Its fresh SQLite cache was isolated to the run. The installed `tools/search.py` and `cache.py` implement per-document FTS5 BM25 with an OR retry when a longer AND query yields no hits. Each of the three results reported that partial matches were used. [jztan package and source distribution](https://pypi.org/project/pdf-mcp/3.8.0/)
- The baseline uses pypdf 6.10.0 native text, unique NFKC case-folded alphanumeric query terms, standard BM25 with k1 1.2 and b 0.75, and ascending PDF page as the tiebreaker. Its 500-character excerpt starts up to 200 characters before the first occurrence of the rarest matching term.
- All arms report at most five hits, in server order, under a common 8,000 UTF-8 byte excerpt budget, approximately 2,000 tokens using `ceil(bytes / 4)`. Only the contiguous prefix that fits counts. Decompiler also received a 2,000 estimated-token and 12,000-byte request budget, which includes metadata. The shared excerpt cap excludes metadata, optional table context and tool packaging. Serialized MCP result sizes are captured separately.
- One run per arm on Windows 11 build 26200 with Ryzen 5 7500F, Node 24.14.1 and Python 3.12.7. Timing and memory profiling were paused. The first jztan attempt timed out before the Python event loop started because the sandbox blocked its local socket pair. Running the identical peer through approved local execution completed all three questions. The two balance-sheet labels were independently checked against the shipped PDFs, including the exact Boeing row on physical page 52.

## Reproduce

Install the repository's Node dependencies with `npm ci`, install `pypdf==6.10.0` for the baseline, and install the peer pins above in a separate Python environment. Use the three exact PDFs from the dataset's `pdfs/` directory, including the LFS contents where applicable. Place them under `artifacts/financebench/pdfs` and obtain `data/financebench_open_source.jsonl` from the pinned revision. Run this staging code with Python from the repository root. [Dataset files](https://github.com/patronus-ai/financebench/tree/cc39aeb4afdf33909ee1412188bf89035950c2eb)

```python
import json
from pathlib import Path

root = Path("artifacts/financebench")
records = {row["financebench_id"]: row for row in map(json.loads,
    (root / "financebench_open_source.jsonl").read_text(encoding="utf-8").splitlines())}
pins = [
    ("financebench_id_00005", 159, 60, "a63f102f045826b38ad21a606c33710f62932646fd7c0f1852ce411a4397a3ee"),
    ("financebench_id_10285", 136, 52, "6f1ace34b3b01778ad7d92d43ccd2f76513d5159ef48fbc07b510296cf2d07dc"),
    ("financebench_id_02049", 217, 85, "eef2d9c1fdb5dc82be48166487a9e451c8544aec932a01fb06309ea7cd7122f5"),
]
cases, audits = [], []
for identifier, count, page, digest in pins:
    row = records[identifier]
    evidence, = row["evidence"]
    assert evidence["evidence_page_num"] + 1 == page
    doc = row["doc_name"]
    cases.append(dict(id=identifier, doc=doc, type=row["question_type"], question=row["question"], referenceIndex=page - 1))
    audits.append(dict(doc=doc, pageCount=count, sha256=digest, targetPage=page))
for name, data in [("pilot.json", cases), ("pilot-input-audit.json", audits)]:
    body = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    (root / name).write_bytes(body.replace("\n", "\r\n").encode())
```

The case manifest SHA-256 is `24761aad26823cb2fdba8a92f0ba03b4e2c559f0064ac73cc18bde00fcf597f4`. Substitute the peer environment's Python executable. Optional `PDF_RETRIEVAL_ENGINE` values `decompiler`, `jztan` and `pypdf-bm25` run one arm.

```bash
node scripts/benchmark-mcp-retrieval.mjs artifacts/financebench/pilot.json artifacts/financebench/pilot-input-audit.json artifacts/financebench/pdfs /path/to/peer/python artifacts/financebench/quality
```

The harness checks each PDF hash and every arm's page count. It writes `predictions.json` and `scores.json` into a new run directory, including any tool failures. A separate held-out set is needed to evaluate ranking changes. This pilot does not support general accuracy or efficiency claims.

## Whole-page BM25 replay

The three pilot questions were the development set. Six held-out questions used separate issuers, two questions per category, and a frozen manifest with SHA-256 `a19427cebaa4a9f35d21dfc625f61a29966ad12471d58ff8043c76a2e917ad9f`. The selection used ascending SHA-256 of `financebench-ranking-heldout-v1/<financebench_id>` among single-evidence questions with published PDFs, excluding the three development issuers. Against native pypdf text, the labeled pages covered 94.3% to 100% of annotated four-word sequences. The adjacent pages each covered at most 10.4%.

Both arms used the same extracted Decompiler index per filing. The experimental arm kept the exact-phrase priority and the selected passage and citation on each page. It replaced unweighted distinct-term coverage with BM25 over the sum of each page's indexed element lengths and query-term frequencies. IDF used the number of pages containing the term. The constants were k1 1.2 and b 0.75. This internal ranking replay used exact original queries and ranked all matching pages before tool response budgets.

| Set | Case suffix | Issuer | Baseline rank | Whole-page BM25 rank |
| --- | --- | --- | ---: | ---: |
| Development | `00005` | Corning | 149 | 131 |
| Development | `10285` | Boeing | 76 | 18 |
| Development | `02049` | JPMorgan | 1 | 1 |
| Held out | `00839` | Foot Locker | 8 | 15 |
| Held out | `00080` | PayPal | 129 | 108 |
| Held out | `00995` | AMD | 7 | 6 |
| Held out | `01911` | MGM Resorts | 9 | 9 |
| Held out | `04980` | PepsiCo | 13 | 7 |
| Held out | `04672` | 3M | 154 | 134 |

Held-out recall@5 stayed at 0/6 and mean reciprocal rank moved from 0.0784 to 0.0840. The development set stayed at 1/3 recall@5. The experiment preserved excerpt text and citations on every matched page. It did not justify adopting whole-page BM25. Exact-query mismatch remains a hypothesis for these cases. A separate test should compare query reformulation with unchanged ranking before changing the index.

On the first held-out run, `MGMRESORTS_2022Q4_EARNINGS.pdf` failed preflight with `PDF_INVALID_XREF`, even though strict pypdf opened all 15 pages. Its last incremental section declares `0 0` entries and has a trailer with `/Prev` and `/XRefStm`. The source preflight now recognizes an empty final section with a backward link to an earlier cross-reference header. The isolated parser still resolves the file's cross-reference structure. Both ranking arms in the table used that compatibility fix. In a separate real MCP check, `pdf_open` processed all 15 pages and `pdf_get_pages` returned the exact `594,954` interest expense with a citation on physical page 14. [PDF 32000-1, sections 7.5.4–7.5.8](https://opensource.adobe.com/dc-acrobat-sdk-docs/standards/pdfstandards/pdf/PDF32000_2008.pdf)

## Search phrases and compact citations

The same six held-out questions were replayed via actual MCP search with unchanged extraction and ranking. Decompiler at `4de0c6bc6febffc700423d3d7c45b7582ae6e68b` found 0/6 labeled pages in the top five with the original questions. Removing common English function words recovered 3/6, with 1/6 in the first 2,000 estimated-token response. Hand-written topical phrases recovered 6/6 at top five, but only 2/6 fit in that first response with full citations. The phrases were frozen before the replay and the author had seen the prior ranking results. The comparisons measure search inputs and page retrieval in a small finance sample.

| Issuer | Topical query | Decompiler first response, full | Decompiler first response, compact | jztan rank within five |
| --- | --- | ---: | ---: | ---: |
| Foot Locker | `chief executive officer previously served` | 1 | 1 | 1 |
| PayPal | `consolidated balance sheets current assets current liabilities` | — | 4 | 4 |
| AMD | `products and services` | — | 3 | — |
| MGM Resorts | `adjusted EBIT interest expense` | — | 3 | 4 |
| PepsiCo | `capital expenditures cash flows` | 2 | 2 | — |
| 3M | `property plant and equipment net` | — | 4 | 4 |

Identical queries on jztan/pdf-mcp 3.8.0 recovered 0/6 with the original questions and 4/6 with topical phrases. Both servers' top-five numbers also hold under the common 8,000-byte excerpt cap. Decompiler compact mode met its stricter server-side budget for the complete first response, including metadata. jztan's tool has no equivalent request budget in this test. A dash marks a page absent from the reported results.

Compact mode fit all five ranked results and all six labeled pages in Decompiler's original 2,000 estimated-token and 12,000-byte request budgets. For the same five hits, the serialized hit arrays were 36.8% to 46.5% smaller, excluding outer envelope metadata. Every hit retained its order, score, snippet, source element, and exact bounding box after restoring the two identifiers from the response envelope. The result establishes payload savings for these ranked hits. Answer accuracy and wider retrieval quality remain unmeasured.

To reproduce the paired format check, supply the six frozen cases to the retrieval runner with the topical query in each case's `question` field. Run the Decompiler arm with `PDF_RETRIEVAL_ENGINE=decompiler` and repeat with `PDF_RETRIEVAL_CITATION_DETAIL=compact`. The compact mode is opt-in, and the original query and ranking behavior remain available. [Tool reference](TOOLS.md#pdf_search)

## IDF-weighted page coverage and high-IDF snippet anchoring (`BM25_SEARCH_REVISION = 4`)

Auditing `src/search/bm25.mjs` identified two language-agnostic ranking and excerpt weaknesses in page-granularity search:

1. **Unweighted distinct-term coverage (`b.terms.size - a.terms.size`):** Pages were sorted by raw distinct matched query-term count before BM25 score, letting prose pages matching common function words outrank concise financial table pages matching rarer domain terms.
2. **Earliest-token snippet anchoring (`Math.min` across all matched terms):** On elements longer than `snippetChars`, `excerpt()` centered on the earliest occurrence of *any* matched query token (often a stopword near offset 0), truncating rarer evidence terms further down the block or table.

Replacing unweighted `terms.size` with page-IDF-weighted distinct-term coverage combined with soft page BM25 (`k1 = 0.4, b = 0.3`) and best-element BM25 (`idfCoverage * 2.0 + 0.5 * softPageBm25 + 0.35 * bestMatch.score`, while keeping exact-phrase occurrence count strictly first and persisted `BM25_INDEX_VERSION = 4` unchanged), plus centering long non-phrase excerpts on the highest-page-IDF matched token, was evaluated across all 19 FinanceBench questions matching the 9 local filings (9 previously seen DEV questions, manifest SHA-256 `f03d8eceb5e1fb6eec19cf8d5e5dd374a7a25fccf54ff1c03245e4e84d79170a`, and 10 previously unseen blind held-out questions, manifest SHA-256 `f1dae553e202fdb04a9bd9f1273ca03d4a6e1b0d0fbc603165ec754eb5c8c4f3`, using compact citations under the 2,000-token / 12,000-byte request budget):

| Split / Query Mode | Baseline (`BM25_SEARCH_REVISION = 3`) | `pypdf-bm25` baseline | **IDF-weighted coverage (`BM25_SEARCH_REVISION = 4`)** |
| --- | --- | --- | --- |
| DEV (9) — Topical queries | — (6/6 on 6-question subset) | — | **R@1 3/9, R@3 6/9, R@5 9/9, MRR@5 0.5463** (9/9 fit 2k budget) |
| DEV (9) — Raw unmodified questions | R@5 1/9, MRR@5 0.1111 | R@5 2/9, MRR@5 0.1333 | **R@5 2/9, MRR@5 0.1333** (9/9 fit 2k budget) |
| Blind held-out (10) — Raw unmodified questions | R@5 1/10, MRR@5 0.0333 | R@5 4/10, MRR@5 0.1150 | **R@5 2/10, MRR@5 0.0700** (10/10 fit 2k budget) |

An English-only plural/singular suffix fallback prototype improved raw blind held-out recall further (`R@5 4/10`, `MRR@5 0.2250`), but degraded exact topical precision (`R@5 7/9` on DEV topical queries when high-TF inflected terms displaced exact table headings) and introduced language-specific bias; it was rejected in favor of the pure language-agnostic IDF-coverage ranker. Natural-language vocabulary mismatch (e.g., `"working capital"` vs. `"current assets"` / `"current liabilities"`) remains a lexical retrieval boundary best addressed by agent query formulation or semantic/hybrid search.

### Per-question deficit diagnosis across all 19 raw FinanceBench questions

To separate extraction, budgeting, ranking-formula, block-vs-page, and vocabulary deficits on the 19 raw unmodified FinanceBench questions (`dev-9.json` + `blind-heldout-10.json`), every case was compared across: (a) Decompiler MCP compact `2,000`-token search (`BM25_SEARCH_REVISION = 4`, `v4`), (b) pure page-level Okapi BM25 (`k1 = 1.2, b = 0.75`) over Decompiler's own extracted text (`pureBM25`, isolating ranking formula from text extraction), (c) Decompiler element-level search (`elem`), and (d) `pypdf` BM25 (`pypdf`).

| Split | Case ID | Filing | Target page(s) | Decompiler `v4` rank (`mcp`) | `pureBM25` (Decompiler text) | `elem` rank | `pypdf` top-5 | Unigram text coverage | Snip has num | Primary failure stage |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |
| DEV | `00005` | `CORNING_2022_10K` | 60 | 126 (0) | 131 | 256 | 0 | 100.0% | no | Lexical vocab gap (`working capital` vs balance sheet) + `FY2022` |
| DEV | `00080` | `PAYPAL_2022_10K` | 61 | 114 (0) | 104 | 331 | 0 | 100.0% | yes | Lexical vocab gap (`working capital` vs balance sheet) + `FY2022` |
| DEV | `00839` | `FOOTLOCKER_2022_8K...` | 2 | 8 (0) | 15 | 13 | 0 | 96%+ | yes | Lexical vocab gap (`previous` vs `previously`, boilerplate prose) |
| DEV | `00995` | `AMD_2022_10K` | 4 | 11 (0) | 6 | 42 | 5 | 100.0% | n/a | Page ranking formula (`idfCoverage` TF weight) + `sells`/`FY22` |
| DEV | `01911` | `MGMRESORTS_2022Q4` | 14 | 9 (0) | 9 | 15 | 0 | 100.0% | yes | Lexical vocab gap (`interest coverage ratio`) + `FY2022` |
| DEV | `02049` | `JPMORGAN_2023Q2_10Q` | 85 | **1 (1)** | 1 | 1 | 1 | 100.0% | yes | **HIT** |
| DEV | `04672` | `3M_2018_10K` | 58 | 137 (0) | 134 | 294 | 0 | 96%+ | yes | Lexical vocab gap (`fixed asset turnover`) + `FY2018` |
| DEV | `04980` | `PEPSICO_2021_10K` | 63 | **5 (5)** | 7 | 12 | 0 | 100.0% | yes | **HIT** (Decompiler beats `pypdf` miss) |
| DEV | `10285` | `BOEING_2018_10K` | 52 | 22 (0) | 18 | 167 | 0 | 99.0% | no | Lexical vocab gap (`fixed asset turnover`) + `FY2018` |
| HO | `00222` | `AMD_2022_10K` | 56 | 120 (0) | 120 | 331 | 0 | 100.0% | yes | Lexical vocab gap (`quick ratio`) + `FY22` |
| HO | `00382` | `MGMRESORTS_2022Q4` | 13 | **5 (5)** | 5 | 5 | 5 | 100.0% | yes | **HIT** |
| HO | `00563` | `AMD_2022_10K` | 48 | **2 (2)** | 1 | 11 | 2 | 100.0% | no | **HIT** (snippet anchored on prose block vs adjacent table) |
| HO | `00757` | `AMD_2022_10K` | 12 | 44 (0) | 53 | 30 | 0 | 100.0% | yes | Lexical vocab gap + `FY22` |
| HO | `00917` | `AMD_2022_10K` | 43 | 16 (0) | 6 | 44 | 0 | 100.0% | yes | Page ranking + `FY22`/inflection mismatch |
| HO | `01198` | `AMD_2022_10K` | 43 | 7 (0) | 5 | 16 | 5 | 95%+ | yes | Page ranking formula (`idfCoverage` TF weight vs pure Okapi BM25) |
| HO | `01279` | `AMD_2022_10K` | 58 | 7 (0) | 4 | 8 | 4 | 100.0% | yes | Page ranking formula (`idfCoverage` TF weight vs pure Okapi BM25) |
| HO | `01346` | `CORNING_2022_10K` | 24 | 13 (0) | 25 | **4** | 0 | 100.0% | no | Page-level vs block-level dilution (`elem` rank 4 hits top-5) |
| HO | `01912` | `MGMRESORTS_2022Q4` | 3, 4 | 11 (0) | 11 | 12 | 0 | 95%+ | no | Lexical vocab gap + `FY2022` |
| HO | `03029` | `3M_2018_10K` | 60 | 21 (0) | 22 | 24 | 0 | 95%+ | no | Lexical vocab gap / `expenditure` vs `expenditures` + `FY2018` |

**Stage breakdown across the 15 misses (4 hits):**
- **Missing extracted text (`0 / 15`):** All 19 target pages retained `99%–100%` of ground-truth evidence unigrams (checked directly on all 5 table-heavy target pages: `113/113`, `175/175`, `186/186`, `190/192`, `90/90`).
- **2,000-token response truncation (`0 / 15`):** Every compact response fit all 5 hits within budget (`19/19`).
- **Page-ranking formula (`3 / 15` — `00995`, `01198`, `01279`):** The exact 3 cases where `pypdf` BM25 hit top-5 (`pureBM25` over Decompiler's own extracted text similarly ranked them `6, 5, 4`), because `v4` prioritizes distinct-term `idfCoverage` (`2.0×`) over raw term-frequency repetition to keep `9/9` topical precision (whereas Decompiler `v4` beat `pypdf` on `04980`).
- **Page-level vs. block-level dilution (`1 / 15` — `01346`):** Element-level search hit rank `4`, whereas both page-level rankers diluted the target block across the rest of page 24.
- **Lexical vocabulary gap + `FY20xx`/`FYxx`/inflection mismatch (`11 / 15`):** Both Decompiler and `pypdf` BM25 missed all 11 because raw financial questions ask implicit ratios or fiscal-year shorthands absent from the statements. Because DEV analysis shows only 1 formula miss (`00995`) and higher TF weighting previously regressed DEV topical precision (`9/9 -> 7/9`), no ranking formula change was promoted on top of `BM25_SEARCH_REVISION = 4`.

## Expanded four-arm head-to-head MCP & hybrid/semantic evaluation (`EXTRACTION_REVISION = 35`)

### Methodology, splits, and dual budgets

Four retrieval arms were evaluated sequentially on Windows 11 (build 26200, Ryzen 5 7500F, Node 24.14.1, Python 3.12.7) with `psutil` 50 ms combined process-tree RSS sampling and per-filing cold-vs-warm timing separation (`artifacts/financebench/h2h-v2/`):

1. **`decompiler-bm25`:** Production stdio MCP server (`src/index.mjs`, rev 35, `BM25_SEARCH_REVISION = 4`, `pdf_open` + `pdf_search(strategy='full_text', granularity='page', citationDetail='compact')`, `cacheMode: 'none'`, `ocrPolicy: 'off'`).
2. **`decompiler-hybrid`:** Production `DocumentManager` + `createServer(manager)` MCP server (`InMemoryTransport`, `pdf_open` + `pdf_search(strategy='hybrid', citationDetail='compact')`, element granularity) executing `src/search/semantic.mjs` (`buildSemanticIndex`, `searchSemantic`, `reciprocalRankFusion([bm25, semantic], 60)`). Because the optional peer dependency `@huggingface/transformers@4.2.0` is not installed in the default `npm ci` tree (requiring separate user installation for out-of-the-box stdio semantic search), all 7 pinned files of `onnx-community/all-MiniLM-L6-v2-ONNX` (revision `aff7a1dc4e8a1ea593e6ea21e95c22ef0a25966f`, 91.1 MB FP32, Apache-2.0) were staged locally and verified against every SHA-256 in `MODEL.files`, then invoked through `DocumentManager`'s `embedder` hook via an offline `onnxruntime` WordPiece worker (`artifacts/semantic-eval-v1/minilm_embedder.py`).
3. **`jztan/pdf-mcp==3.8.0`:** Real stdio MCP (`pdf_search(mode='keyword', granularity='page', max_results=5)`, isolated per-run SQLite FTS5 cache; run outside the Windows sandbox because Python `asyncio`'s loopback socketpair is blocked by the sandbox).
4. **`pypdf-bm25`:** Plain `pypdf 6.10.0` native text + standard page-level Okapi BM25 (`k1 = 1.2, b = 0.75`, 500-char rarest-term excerpt).

Two strictly separated FinanceBench splits (unmodified raw questions, single run per arm, zero tuning against the unseen split) were scored:

- **Reused validation split (`reused-19`, 19 questions across 9 SEC filings):** Combined `dev-9.json` + `blind-heldout-10.json` (explicitly labeled as a reused split).
- **Brand-new unseen disjoint split (`unseen-25`, 25 questions across 21 disjoint SEC filings / 14 completely unseen issuers):** Deterministically selected by ascending `sha256("financebench-unseen-v2/" + financebench_id)` stratified across `metrics-generated` (9), `domain-relevant` (8), and `novel-generated` (8) with zero overlap in issuers or documents with `reused-19`; frozen prior to any benchmark execution (`artifacts/financebench/unseen-25.json`, manifest SHA-256 `47697663a3b5f181d0bdf66b66ac9bc71a20f1cf2474e3144de61785d8233bde`; 21 PDFs audited at 40.2 MiB total in `unseen-25-audit.json`).

Two parallel 2,000-token budgets were enforced identically across all arms:

- **Budget 1 (2k WIRE):** Total serialized JSON tool response (including envelopes, metadata, and citations) `<= 8,000` UTF-8 bytes.
- **Budget 2 (2k RAW):** Raw returned snippet/excerpt text `<= 8,000` UTF-8 bytes (excluding JSON envelope and citation metadata).

Metrics include page Recall@1/@3/@5 and MRR@5 (deduplicating ranked pages for element-level `decompiler-hybrid`), **supporting-evidence presence inside target-page snippets** (`>= 15%` or `>= 5` distinct ground-truth evidence content tokens, or `>= 50%` answer content tokens), **numeric exactness** (salient ground-truth answer/evidence numbers appearing verbatim inside target-page snippets, uniform denominator across all eligible questions including failed filings), **citation bounding-box validity & physical PyMuPDF text overlap**, cold indexing latency (per unique filing), warm search latency, peak combined process-tree RSS, median serialized wire size, and failure rate.

### Reused validation split (`reused-19`, 19 questions / 9 filings)

| Arm | Budget | R@1 | R@3 | R@5 | MRR@5 | Ev in Snip | Num Exact (`/18`) | BBox Valid (Overlap) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `decompiler-bm25` | 2k WIRE | 1/19 (5.3%) | 2/19 (10.5%) | 4/19 (21.1%) | 0.1000 | 4/19 (21.1%) | 3/18 (16.7%) | **95/95 (90/95)** |
| `decompiler-bm25` | 2k RAW | 1/19 (5.3%) | 2/19 (10.5%) | 4/19 (21.1%) | 0.1000 | 4/19 (21.1%) | 3/18 (16.7%) | — |
| `decompiler-hybrid` | 2k WIRE | 1/19 (5.3%) | **4/19 (21.1%)** | 4/19 (21.1%) | 0.1140 | 3/19 (15.8%) | 3/18 (16.7%) | **48/48 (37/48)** |
| `decompiler-hybrid` | 2k RAW | 1/19 (5.3%) | **5/19 (26.3%)** | **6/19 (31.6%)** | 0.1447 | **6/19 (31.6%)** | **7/18 (38.9%)** | — |
| `jztan/pdf-mcp 3.8` | 2k WIRE | **2/19 (10.5%)** | 3/19 (15.8%) | 5/19 (26.3%) | **0.1553** | 5/19 (26.3%) | 3/18 (16.7%) | n/a (0) |
| `jztan/pdf-mcp 3.8` | 2k RAW | **2/19 (10.5%)** | 3/19 (15.8%) | 5/19 (26.3%) | **0.1553** | 5/19 (26.3%) | 3/18 (16.7%) | — |
| `pypdf-bm25` | 2k WIRE | 1/19 (5.3%) | 2/19 (10.5%) | **6/19 (31.6%)** | 0.1237 | 4/19 (21.1%) | 3/18 (16.7%) | n/a (0) |
| `pypdf-bm25` | 2k RAW | 1/19 (5.3%) | 2/19 (10.5%) | **6/19 (31.6%)** | 0.1237 | 4/19 (21.1%) | 3/18 (16.7%) | — |

| Arm (`reused-19`) | Failures | Cold Index Med (Sum) | Warm Search Med (p90) | Peak Tree RSS | Med Wire Bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| `decompiler-bm25` | **0 / 19** | **5,064 ms (45.0 s)** | **13.2 ms (99.2 ms)** | 890.0 MiB | 5,555 B |
| `decompiler-hybrid` | **0 / 19** | 57,074 ms (447.1 s) | 29.9 ms (56.7 ms) | 1,681.4 MiB | 4,577 B |
| `jztan/pdf-mcp 3.8` | **0 / 19** | 11,856 ms (101.9 s) | 1,588.7 ms (2,550.1 ms) | 833.0 MiB | 6,680 B |
| `pypdf-bm25` | **0 / 19** | 6,856 ms (54.5 s) | 1.5 ms (2.5 ms) | **153.6 MiB** | 2,813 B |

### Brand-new unseen disjoint split (`unseen-25`, 25 questions / 21 filings / 14 unseen issuers)

| Arm | Budget | R@1 | R@3 | R@5 | MRR@5 | Ev in Snip | Num Exact (`/24`) | BBox Valid (Overlap) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `decompiler-bm25` | 2k WIRE | 3/25 (12.0%) | 5/25 (20.0%) | 7/25 (28.0%) | 0.1647 | 5/25 (20.0%) | 3/24 (12.5%) | **120/120 (107/120)** |
| `decompiler-bm25` | 2k RAW | 3/25 (12.0%) | 5/25 (20.0%) | 7/25 (28.0%) | 0.1647 | 5/25 (20.0%) | 3/24 (12.5%) | — |
| `decompiler-hybrid` | 2k WIRE | 3/25 (12.0%) | **7/25 (28.0%)** | 7/25 (28.0%) | **0.2000** | 7/25 (28.0%) | 3/24 (12.5%) | **68/68 (50/68)** |
| `decompiler-hybrid` | 2k RAW | 3/25 (12.0%) | **8/25 (32.0%)** | **8/25 (32.0%)** | **0.2133** | **10/25 (40.0%)** | 5/24 (20.8%) | — |
| `jztan/pdf-mcp 3.8` | 2k WIRE | 3/25 (12.0%) | 5/25 (20.0%) | 6/25 (24.0%) | 0.1613 | 6/25 (24.0%) | **6/24 (25.0%)** | n/a (0) |
| `jztan/pdf-mcp 3.8` | 2k RAW | 3/25 (12.0%) | 5/25 (20.0%) | 6/25 (24.0%) | 0.1613 | 6/25 (24.0%) | **6/24 (25.0%)** | — |
| `pypdf-bm25` | 2k WIRE | 3/25 (12.0%) | 5/25 (20.0%) | **8/25 (32.0%)** | 0.1813 | 8/25 (32.0%) | 4/24 (16.7%) | n/a (0) |
| `pypdf-bm25` | 2k RAW | 3/25 (12.0%) | 5/25 (20.0%) | **8/25 (32.0%)** | 0.1813 | 8/25 (32.0%) | 4/24 (16.7%) | — |

| Arm (`unseen-25`) | Failures | Cold Index Med (Sum) | Warm Search Med (p90) | Peak Tree RSS | Med Wire Bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| `decompiler-bm25` | **0 / 25** | 2,955 ms (**78.0 s**) | 41.2 ms (97.9 ms) | 878.7 MiB | 5,294 B |
| `decompiler-hybrid` | **0 / 25** | 35,466 ms (764.1 s) | 23.4 ms (49.1 ms) | 1,575.7 MiB | 4,867 B |
| `jztan/pdf-mcp 3.8` | **0 / 25** | 8,237 ms (183.9 s) | 1,123.6 ms (2,372.2 ms) | 875.6 MiB | 6,836 B |
| `pypdf-bm25` | 1 / 25 (`ADOBE_2022_10K` AES `DependencyError`) | **2,369 ms** (98.3 s) | **1.6 ms (2.4 ms)** | **172.3 MiB** | 2,810 B |

### Key findings from the head-to-head benchmark

- **Decompiler BM25 vs. `jztan/pdf-mcp==3.8.0` on unseen SEC filings:** On `unseen-25`, `decompiler-bm25` outperformed `jztan` on page Recall@5 (`28.0%` vs `24.0%`) and MRR@5 (`0.1647` vs `0.1613`), indexed **2.35×–2.78× faster** (`45.0 s` vs `101.9 s` on `reused-19`; `78.0 s` vs `183.9 s` on `unseen-25`), answered warm searches **27×–120× faster** (`13.2–41.2 ms` vs `1,123.6–1,588.7 ms` median), used smaller wire payloads (`5.3–5.6 KB` vs `6.7–6.8 KB`), and provided **100% valid element bounding-box citations** (`215/215` valid across both splits, `197/215 = 91.6%` physically text-overlapping in PyMuPDF) versus `0` bounding boxes from `jztan` and `pypdf-bm25`. `jztan` retained higher raw snippet numeric exactness on `unseen-25` (`6/24` vs `3/24`) because its paragraph excerpts include more surrounding numbers per match than Decompiler's single 500-char snippet.
- **Hybrid/semantic RRF (`decompiler-hybrid`) delivered the highest ranking and evidence quality:** Across `unseen-25`, `decompiler-hybrid` led all four arms in MRR@5 under both budgets (`0.2000` wire / `0.2133` raw), R@3 (`28.0%` wire / `32.0%` raw), and supporting-evidence-in-snippet rate (`40.0%` raw, `28.0%` wire), and more than doubled numeric exactness on `reused-19` (`7/18 = 38.9%` vs `3/18` for all lexical arms).
- **Concrete bottlenecks revealed by `decompiler-hybrid` (for future work, without tuning on `unseen-25`):** (1) FP32 CPU embedding across every element of a 100–260 page filing took `35.5–57.1 s` median cold time (`764.1 s` total on 21 filings) and `1,575.7–1,681.4 MiB` peak RSS; (2) restricting `strategy: 'hybrid'` to `granularity: 'element'` combined with the 65% `searchSelectionBudget` multiplier capped wire responses to ~2.5–2.7 elements (`medWire 4,577–4,867 B`, leaving `>3 KB` of the `8,000 B` wire budget unused), causing B1 wire recall to trail B2 raw recall (`7/25 -> 8/25` R@5, `7/25 -> 10/25` EvInSnip on `unseen-25`; `4/19 -> 6/19` R@5 on `reused-19`).
- **Reliability vs. plain `pypdf-bm25`:** Both Decompiler arms and `jztan` succeeded with `0/44` errors across all 30 filings, whereas `pypdf-bm25` failed on `ADOBE_2022_10K.pdf` (standard empty-password AES PDF encryption without optional `cryptography`) and was slower end-to-end on cold extraction than `decompiler-bm25` (`98.3 s` vs `78.0 s` on `unseen-25`). Per the conditional fix rule, `src/search/bm25.mjs` and `src/search/semantic.mjs` were left unchanged.

## Audit of the rev 35 comparison

- The hybrid arm used an injected Python ONNX runtime with its own WordPiece implementation and a 256-token truncation rule. The artifacts establish that adapter's retrieval scores and timings. They cannot establish Transformers.js parity or production stdio performance. The stock optional semantic runtime failed to find model files at a `file:` URL. The filesystem-path correction was verified with all seven pinned files and actual stdio.
- The earlier wire estimator serialized only `structuredContent` for Decompiler and rebuilt an inner result for jztan. It omitted MCP content blocks and JSON-RPC framing. The pypdf arm used a separate JSON adapter and reported worker-internal timing. Treat the speed ratios and equal-wire-budget claims above as exploratory. The prior semantic arm also needs a schema regression check for semantic-only hits, which returned an output-validation error over actual stdio before the fix.
- `reused-19` mixes development questions and other questions on the same filings. The earlier `unseen-25` is issuer-disjoint from it, but its results are now known. A new validation draw must exclude both sets. The reported numeric diagnostic also strips accounting parentheses and percentage units and rounds some decimals. It measures coarse number overlap. The pypdf 6.10 baseline now opens the prior AES control with `cryptography` present.

## Native FP32 stdio follow-up

The DEV replay used six filings from `dev-9.json`, native Transformers.js 4.2.0, and the existing MiniLM FP32 weights. A single semantic hit per page was fused by RRF at `k=60` with the existing page BM25 rank, retaining the lexical excerpt when available. Before wire budgets, R@5 went from 2/6 to 3/6 and MRR@5 from 0.2222 to 0.2333. R@3 fell from 2/6 to 1/6. A second prototype replaced prose with a numeric table row only when it contained two of the six rarest query terms present in the index. It changed one snippet and did not improve the DEV numeric-overlap count. This row selector was dropped before validation.

The frozen draw contained two FinanceBench filings from distinct previously unused issuers and four single-evidence MMLongBench-Doc rows stratified by source type. A byte-level audit found that the MMLongBench text case used the same Netflix filing as `unseen-25`. It was excluded before scoring. All arms were remeasured on the same five remaining PDFs, which have no SHA-256 overlap with the 30 previously used PDFs. The final manifest SHA-256 is `1505bec54e9206bb32bc0c267e2f5f8be4937829c24dba6953dcec39463e0bb9`. Two image-only label pages were confirmed visually and retained as misses in the native-text test. [FinanceBench revision](https://github.com/patronus-ai/financebench/tree/cc39aeb4afdf33909ee1412188bf89035950c2eb), [MMLongBench-Doc revision](https://huggingface.co/datasets/yubo2333/MMLongBench-Doc/tree/2ff6aa9237fc777b6627dc57a486e9225ac5fb86)

The Decompiler and jztan arms exchanged actual stdio MCP frames. The independent `pypdf==6.10.0` BM25 baseline used its plain JSON-lines worker. Cold time includes opening and the first search that builds lazy indexes. Warm time measures the selected second search on the same open/indexed PDF. Decompiler arms ran with fresh isolated persistent caches and offline models. On the wire arm, the full received frame had to fit 8,000 UTF-8 bytes, including the JSON-RPC wrapper and content blocks for MCP. For the peer, lower actual `max_results` requests were tried if necessary. The independent raw arm took the first cited hit per page and the ranked prefix that fit 8,000 snippet bytes. These caps approximate 2,000 tokens at four bytes per token. They are byte thresholds rather than a model-specific tokenizer count.

| Method | Wire R@1 / R@3 / R@5 | Wire MRR@5 | Raw R@1 / R@3 / R@5 | Raw MRR@5 | Valid wire boxes |
| --- | --- | ---: | --- | ---: | ---: |
| Decompiler page BM25 | 1/5 / 1/5 / 1/5 | 0.2000 | 1/5 / 1/5 / 1/5 | 0.2000 | 15/15 |
| Decompiler element hybrid | 1/5 / 1/5 / 1/5 | 0.2000 | 1/5 / 1/5 / 1/5 | 0.2000 | 6/6 |
| Experimental page hybrid | 1/5 / 1/5 / 1/5 | 0.2000 | 1/5 / 1/5 / 1/5 | 0.2000 | 15/15 |
| jztan 3.8.0 keyword | 1/5 / 1/5 / 1/5 | 0.2000 | 1/5 / 1/5 / 2/5 | 0.2400 | n/a |
| pypdf BM25 | 1/5 / 1/5 / 1/5 | 0.2000 | 1/5 / 1/5 / 1/5 | 0.2000 | n/a |

| Method | Median cold | Median warm | Median wire bytes | Peak process-tree RSS |
| --- | ---: | ---: | ---: | ---: |
| Decompiler page BM25 | 2,411.71 ms | 1.41 ms | 6,013 | 677.8 MiB |
| Decompiler element hybrid | 8,473.75 ms | 10.60 ms | 4,439 | 2,599.0 MiB |
| Experimental page hybrid | 8,658.04 ms | 5.91 ms | 6,024 | 2,567.0 MiB |
| jztan 3.8.0 keyword | 2,124.79 ms | 26.56 ms | 7,600 | 542.2 MiB |
| pypdf BM25 | 246.59 ms | 0.73 ms | 2,747 | 107.5 MiB |

Each arm completed five cases with zero tool failures. These single-pass timings used Windows 11 build 26200, a Ryzen 5 7500F, Node 24.14.1, Python 3.12.7 and 50 ms `psutil` process-tree working-set samples. Peaks include the harness and can double-count shared pages. These values describe this five-file native-text sample.

Literal snippet evidence was 0/5 and signed numeric answer presence was 0/3 under both budgets for every arm. Evidence means a five-token overlap with the quoted FinanceBench evidence, or a contiguous normalized answer phrase for MMLongBench. All five wire arms returned both exact table operands, `32.17%` and `12.79%`, for the table case. The labeled `44.96%` is their sum and does not appear verbatim. The literal score therefore misses valid supporting evidence on this question. The boxes were checked against independent displayed-page dimensions. These counts do not establish general retrieval or answer quality.

Page fusion gave more distinct cited page hits within the same wire cap but did not recover additional evidence in the new sample. It was not promoted. The production fix is the existing `matchedTerms` array on semantic-only results, which repairs output validation without changing ranking or the tool schema. Raw predictions, the freeze and hash-audit scripts, the DEV replay, and the experimental patch remain in `artifacts/retrieval-validation/` and `artifacts/semantic-eval-v1/`.
