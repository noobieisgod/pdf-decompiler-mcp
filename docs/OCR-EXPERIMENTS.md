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
