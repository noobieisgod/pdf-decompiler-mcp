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
