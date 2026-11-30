# Vector table reconstruction experiments

These experiments follow the [official extraction baseline](EXTRACTION-BASELINE.md) and the [layout and false-table experiments](LAYOUT-EXPERIMENTS.md). They investigate generalized native vector-ruled and horizontal-ruled (booktabs) table reconstruction using MuPDF vector geometry alongside PDF.js text spans.

## Root-cause audit of native table misses

Following extraction revision 32 (`af43721`), native `tables` accuracy on the frozen olmOCR subsets remained at `34.5%` (dev) and `39.4%` (blind held-out), with `no_table_found`, `cell_not_found`, and `table_relation_mismatch` accounting for most failures.

Auditing all 20 development `tables` PDFs via MuPDF `toStructuredText('vectors')` revealed:

- 18 of 20 pages contain native text (1 pure scan, 1 empty).
- **15 of 18 native `tables` pages contain explicit vector rules**:
  - **7 pages** have full horizontal + vertical ruled lattices (including merged header cells via missing interior edges, shaded padding gutters, and multi-column packed PDF.js text spans).
  - **8 pages** have horizontal-ruled / booktabs structures (top, mid, and bottom rules without interior vertical dividers, including vertically stacked tables separated by captions and multi-line centered headers).
  - Only **3 pages** are purely borderless.

Previously, `src/extract/vector-table.mjs` (`recoverVectorTable`) only ran on pages with `>= 4` alternating shaded row bands (`mayHaveRowBands`), `>= 7` vertical header rules, and `>= 32` numeric tokens, leaving both general ruled grids and booktabs tables to borderless text-only inference (`detectTables`).

Separately, auditing the archived OmniDocBench v1.6 baseline (`4d342e4`) showed that 608 of 665 annotated table segments had no predicted table (`has_pred=False`), 54 had edit distance `>= 0.5`, and only 3 had edit distance `< 0.5`.

## Architecture: two-tier generalized vector table reconstruction

Implemented in `src/extract/vector-lattice-tables.mjs` (re-exported by `src/extract/vector-table.mjs`) and exposed via bounded callback `withMupdfPageVectors` in `src/backend/mupdf-page-data.mjs` (`MAX_PAGE_VECTORS = 4096`, `MAX_PAGE_GLYPHS = 50_000`, deterministic WASM handle destruction in `finally`):

1. **Preservation of banded financial tables:** When `visualInspection.mayHaveRowBands` is true, the existing character-verified `recoverVectorTable` (`readBands`) runs first on alternating-band financial tables before generalized vector recovery touches remaining items.
2. **Tier 1 — Vector Lattice Extractor:**
   - Extracts horizontal/vertical strokes, stroked rectangles, and tiled filled cell grids (`>= 6` aligned rectangles), then merges collinear segments within `3.0 pt`.
   - Builds connected H–V grid components, detects merged `rowSpan`/`columnSpan` cells via missing-edge traversal, and subdivides tall unruled body bands when `>= 3` visual rows populate `>= 2` columns.
   - Performs exclusive (non-duplicating) cell span assignment and lazily invokes MuPDF word boxes (`readWords`) ONLY when a multi-token PDF.js span crosses an active interior vertical rule, accepting the split only under exact NFC character conservation.
   - Prunes 100%-empty padding columns (e.g., shaded gutter columns) while keeping `columnSpan` accurate.
3. **Tier 2 — Booktabs / Horizontal-Ruled Extractor:**
   - Groups aligned wide horizontal rules into stacks and splits stacked tables at caption lines (`Table N...`) or wide empty gaps, trimming any leading caption band above the toprule.
   - Discovers column boundaries from body-row X-projection whitespace gutters plus repeated segmented-rule breakpoints (invariant to left/right/center column alignment).
   - Collapses unruled multi-line column headers into one logical header row while preserving two-row spanning super-headers (`headerRows = 2`, `columnSpan >= 2`), and subdivides multi-column body bands while preserving single wrapped rows.
4. **Newspaper / magazine prose-grid guard (`looksLikeProseGrid`):**
   - Rejects decorative grids containing multiple article-length prose cells (`>= 180` chars, `>= 28` words) or multiple columns with consecutive mid-sentence line wraps when short numeric cells (`<= 32` chars) are sparse.
5. **Graceful fallback & bounds:** Only queries MuPDF vectors when `vectorPaintCount > 0 || uncertain` and MuPDF page bounds match the PDF.js viewport within `1.5 pt`. PDF.js-only backends skip vector extraction cleanly and fall back to `detectTables`.

## Controlled DEV and blind held-out evaluation

Evaluated on the exact same frozen, disjoint 90-PDF development (`9e9d9437...`, 447 tests) and 90-PDF blind held-out (`938b72ce...`, 421 tests) olmOCR-Bench manifests using the unmodified pinned olmOCR evaluator (`f7cfe4c2`). Held-out PDFs were never inspected during development or tuning.

### End-to-end production pipeline (`DocumentManager` -> isolated worker -> `getPages` Markdown)

#### Development split (90 PDFs, 447 tests)

| Revision | `tables` (110) | `multi_column` (112) | `long_tiny_text` (165) | `headers_footers` (60) | Micro (447) | Macro |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`4d342e4`) | 30.9% (34) | 15.2% (17) | 12.7% (21) | 56.7% (34) | 23.7% (106) | 28.9% |
| Layout milestone (rev 32, `af43721`) | 34.5% (38) | 71.4% (80) | 53.9% (89) | 51.7% (31) | 53.2% (238) | 52.9% |
| **Vector tables (rev 33)** | **64.5% (71)** | **70.5% (79)** | **53.9% (89)** | **51.7% (31)** | **60.4% (270)** | **60.2%** |

#### Blind held-out split (90 unseen PDFs, 421 tests)

| Revision | `tables` (104) | `multi_column` (126) | `long_tiny_text` (127) | `headers_footers` (64) | Micro (421) | Macro |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`4d342e4`) | 38.5% (40) | 21.4% (27) | 16.5% (21) | 42.2% (27) | 27.3% (115) | 29.7% |
| Layout milestone (rev 32, `af43721`) | 39.4% (41) | 57.9% (73) | 47.2% (60) | 31.2% (20) | 46.1% (194) | 44.0% |
| **Vector tables (rev 33)** | **52.9% (55)** | **57.1% (72)** | **49.6% (63)** | **31.2% (20)** | **49.9% (210)** | **47.7%** |

### Key takeaways and rejected bugs

- **Generalization:** Blind held-out `tables` rose `+13.5 pp` (`39.4% -> 52.9%`) and overall blind held-out micro rose `+3.8 pp` (`46.1% -> 49.9%`, `+22.6 pp` over the `4d342e4` baseline) with negligible per-page overhead (~3–5 ms/page for MuPDF vector walk; `readWords` only runs when packed spans cross vertical rules).
- **Bugs caught during DEV iteration:**
  - *Loose numeric-cell regex:* Counting any cell containing a digit as "numeric" misclassified 500-character newspaper articles mentioning years (`2018`) or amounts (`£4.2bn`) as numeric data cells, defeating `looksLikeProseGrid`. Restricting `isNumericCell` to short cells (`<= 32` chars) plus adding an article-length guard (`>= 180` chars / `>= 28` words) and wrapped-prose continuation guard eliminated false newspaper tables cleanly.
  - *Overlapping cell assignment:* Assigning spans within `±1.5 pt` of a cell rectangle duplicated text into neighboring cells; switching to exclusive centroid/nearest-cell assignment plus exact-NFC-verified MuPDF word splitting fixed packed multi-column financial spans cleanly.
- **Cache & schema invalidation:** `EXTRACTION_REVISION` bumped `32 -> 33` (`src/model/canonical.mjs`) and JSON schemas regenerated via `npm run schemas:generate`.

### Bounds hardening and fail-soft audit (`EXTRACTION_REVISION = 34`)

A follow-up worst-case audit of `src/extract/vector-lattice-tables.mjs` and `src/backend/mupdf-page-data.mjs` hardened vector reconstruction against dense vector graphics, synthetic row-expansion blowups, and text-loss edge cases:

- **Abort-early MuPDF vector/glyph caps (`withMupdfPageVectors`):** Exceeding `4,096` vectors now aborts `structured.walk` immediately and returns `null` (failing soft to native text/borderless detection) rather than feeding a truncated prefix of a dense CAD/chart drawing; exceeding `50,000` glyphs in lazy `readWords()` aborts early and returns `[]`. Across all 90 DEV olmOCR PDFs, the maximum real table vector count was `974`.
- **Explicit caps (`VECTOR_TABLE_LIMITS`):** Enforces `maxInputVectors = 4096`, `maxRawSegments = 8192` (preventing 4× stroked-rectangle segment amplification), `maxMergedLinesPerAxis = 1024`, `maxComponents = 64`, `maxLatticeCols = 35`, `maxLatticeRows = 200` (enforced both before and after synthetic body-band subdivision), `maxBooktabsStackRules = 250`, `maxBooktabsCols = 30`, `maxBooktabsRows = 200`, `maxTableCells = 4000`, `maxProjectionBins = 4096`, `maxTableSpan = 10_000`, `maxTablesPerPage = 32`, and `maxPackedSpanExpansions = 512`.
- **Eliminated quadratic hotspots:** Replaced linear cell-list scanning (`O(items × cells)`) with `O(log(nRows) + log(nCols))` direct `cellGrid[r][c]` binary-search indexing, `O(R²)` `groupVisualRows` scanning with `O(1)` tail checks, and linear `wordsCache.filter` in `expandPackedSpans` with Y-sorted binary search. On a synthetic `600 × 25` (`15,000`-cell) tall expanded grid stress case, latency dropped from `626.7 ms` to `13.9 ms` (`45×` faster) while failing soft cleanly.
- **Exact text-preservation invariant:** Tracks `assignedSources` on retained table cells so only spans actually placed in an accepted table are excluded from `nonTableItems`; any bound failure or out-of-cell span falls back cleanly to prose without dropping text.

## Open limitations

- Purely borderless native tables without vector rules still rely on `detectTables`.
- Scanned / raster tables (including the majority of unmatched OmniDocBench table segments) remain gated by OCR recognition quality (Priority A) and scanned-table reconstruction (`src/extract/ocr-tables.mjs`).
- Full 1,403-page olmOCR-Bench and 1,651-page OmniDocBench v1.6 re-runs have not yet been executed on revision 33; subset gains do not constitute full-benchmark claims.
