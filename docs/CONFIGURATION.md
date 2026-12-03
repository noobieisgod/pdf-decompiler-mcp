# Configuration Reference

Local file access is denied by default until at least one allow root is configured. Deny roots always take precedence. Unrestricted access is an explicit opt-in.

| Environment variable | Default | Meaning |
|---|---:|---|
| `PDF_DECOMPILER_ALLOW_ROOTS_JSON` | `[]` | JSON array of local directories that may contain source PDFs |
| `PDF_DECOMPILER_DENY_ROOTS_JSON` | `[]` | JSON array of denied directories, evaluated after real-path resolution |
| `PDF_DECOMPILER_UNRESTRICTED_LOCAL_ACCESS` | `false` | Opt in to local access outside allow roots; deny roots still apply |
| `PDF_DECOMPILER_ALLOW_UNC` | `false` | Permit UNC sources after all other path checks |
| `PDF_DECOMPILER_MAX_DOCUMENT_BYTES` | `262144000` | Hard PDF byte limit |
| `PDF_DECOMPILER_MAX_PAGES` | `5000` | Hard page-count limit |
| `PDF_DECOMPILER_MAX_DECOMPRESSED_BYTES` | `536870912` | Hard accepted decompressed page-output limit |
| `PDF_DECOMPILER_EXTRACTION_TIMEOUT_MS` | `50000` | Child-process wall-clock deadline |
| `PDF_DECOMPILER_SUBPROCESS_MEMORY_BYTES` | `2147483648` | Sampled aggregate worker-tree RSS threshold. Linux also applies this value per process via `prlimit --as` where available |
| `PDF_DECOMPILER_OCR_POLICY` | `auto` | `auto`, `off`, or `required` |
| `PDF_DECOMPILER_OCR_ENGINE` | `tesseract` | Select `tesseract`, `onnx` (pure-Node ONNX PP-OCR), or `rapidocr` |
| `PDF_DECOMPILER_ONNX_OCR_DIR` | platform user cache | Directory holding SHA-256 verified PP-OCRv5 ONNX models (`pdf-decompiler ocr install`) |
| `PDF_DECOMPILER_RAPIDOCR_PYTHON` | unset | Python executable in the local RapidOCR environment. An unset value allows executable discovery |
| `PDF_DECOMPILER_OCR_THREADS` | `2` | ONNX intra-op thread count from 1 to 4 (used by `onnx` and `rapidocr`) |
| `PDF_DECOMPILER_OCR_LANGUAGES` | `eng` | Up to eight locally installed Tesseract language codes joined with `+`, such as `deu+eng` |
| `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE` | `false` | Permit `pdf_verify_claim` (`provider: "auto"`) to call configured remote decision models; when `false`, `auto` stays strictly offline deterministic |
| `PDF_DECOMPILER_ATTESTATION_KEY` | unset (cache keyring) | Secret key for signing and verifying domain-separated HMAC-SHA256 claim attestations |
| `PDF_DECOMPILER_REQUIRE_ATTESTATION` | `false` | Require valid `supported` HMAC-SHA256 attestations on cited PDF claims in `examples/hooks/verify-claims-hook.mjs` |
| `TYPESAFE_API_KEY` | unset | API key for Stage 2 TypeSafe AI `Jev` (`provider: "jev"`, or `"auto"` when `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` / `--allow-remote-verify` is enabled) |
| `PDF_DECOMPILER_CACHE_MODE` | `persistent` | `persistent`, `ephemeral`, or `none` |
| `PDF_DECOMPILER_CACHE_DIR` | platform user cache | Persistent cache parent |
| `PDF_DECOMPILER_CACHE_RETENTION_DAYS` | `30` | Persistent LRU retention |
| `PDF_DECOMPILER_CACHE_MAX_BYTES` | `2147483648` | Persistent LRU size bound |
| `PDF_DECOMPILER_ALLOW_SHARED_CACHE_ROOT` | `false` | Accept a persistent root whose owner-only permissions cannot be verified |
| `PDF_DECOMPILER_SEMANTIC_ENABLED` | `false` | Enable semantic and hybrid ranking |
| `PDF_DECOMPILER_SEMANTIC_ALLOW_DOWNLOAD` | `false` | Permit first-use download of the pinned model |
| `PDF_DECOMPILER_CURSOR_TTL_MS` | `3600000` | Signed cursor validity period |
| `PDF_DECOMPILER_MARKDOWN_MAX_BYTES` | `16777216` | Maximum complete Markdown export bytes; hard server maximum `67108864` |
| `PDF_DECOMPILER_MARKDOWN_TIMEOUT_MS` | `30000` | Complete Markdown serialization deadline; hard server maximum `120000` |
| `PDF_DECOMPILER_MARKDOWN_MAX_BUFFER_BYTES` | `8388608` | Maximum encoded serializer fragment buffer; hard server maximum `33554432` |
| `PDF_DECOMPILER_MARKDOWN_MAX_ELEMENTS` | `100000` | Maximum elements in a complete export; hard server maximum `500000` |
| `PDF_DECOMPILER_MARKDOWN_MAX_TABLE_ROWS` | `50000` | Maximum total table rows in a complete export; hard server maximum `250000` |
| `PDF_DECOMPILER_MARKDOWN_MAX_TABLE_CELLS` | `500000` | Maximum total table cells in a complete export; hard server maximum `2000000` |
| `PDF_DECOMPILER_MARKDOWN_MAX_CACHE_ENTRY_BYTES` | `16777216` | Maximum complete Markdown cache entry; hard server maximum `67108864` |
| `PDF_DECOMPILER_TIMING` | `false` | Emit sanitized per-phase MCP and stdio timing to stderr |
| `PDF_DECOMPILER_DEBUG` | `false` | Put detailed child diagnostics on stderr; never stdout |

Boolean variables accept `1` or `true`.

The executable (`pdf-decompiler` / `pdf-decompiler-mcp`) accepts `--allow-root`, `--deny-root`, `--cache-mode` (`persistent`, `ephemeral`, or `none`), `--cache-directory`, `--ocr-engine` (`tesseract`, `rapidocr`, or `onnx`), `--rapidocr-python`, `--ocr-threads`, `--ocr-languages`, `--allow-remote-verify`, `--unrestricted-local-access`, `--allow-unc`, and `--debug`. Multiple roots may follow one root option until the next option. The MCPB manifest uses this form so the host can pass user-selected directories without weakening the default policy.

CLI subcommands (`inspect`, `search`, `read`, `table`, `crop`, `verify`) also default to `persistent` cache mode so repeated commands on the same PDF reuse extracted generations and BM25 indexes; pass `--cache-mode ephemeral` or `--cache-mode none` to override per invocation.

Run `tesseract --list-langs` to see installed OCR models. Set `--ocr-languages deu+eng` or the environment equivalent for German and English scans. Language order can affect recognition. If an explicitly selected language pack is missing, opens with OCR enabled return `ocr_language_unavailable`. Install the optional `osd` model to recover text from sideways and upside-down scans. Restart the server after installing additional models and reopen previously extracted PDFs with `refresh: true`. Native text stays available with `ocrPolicy: "off"`.

To use pure-Node ONNX PP-OCR without Python, install the optional peer dependency (`npm install onnxruntime-node`), download the SHA-256 verified PP-OCRv5 models with `pdf-decompiler ocr install`, and verify with `pdf-decompiler doctor --ocr-engine onnx`.

To check an offline RapidOCR environment, run `pdf-decompiler doctor --ocr-engine rapidocr --rapidocr-python <python-executable> --ocr-threads 2`. The environment supplies RapidOCR, ONNX Runtime, PP-OCRv5/v6 detection and recognition weights, and the angle classifier. RapidOCR uses these model files independently of Tesseract's language packs. When OCR cannot recover a page, inspect the reported visual fallback or OCR status.

Windows and macOS sample the aggregate working set and request tree termination at the threshold. Sampling can miss peaks between polls. On supported Linux hosts, inherited `prlimit --as` is a separate operating-system per-process address-space ceiling. Shared pages can contribute to more than one process's working set.

Example:

```powershell
$env:PDF_DECOMPILER_ALLOW_ROOTS_JSON='["C:/Documents/PDFs"]'
$env:PDF_DECOMPILER_CACHE_MODE='none'
node src/index.mjs
```

Configuration affecting extraction changes `extractionFingerprint`. References retained from another generation are rejected instead of being resolved against the current model.

Markdown limits do not change canonical extraction. Complete Markdown resources are separately identified by the extraction fingerprint, Markdown format version, serializer revision, and byte-affecting representation and escaping revisions. Paged compact-table settings do not affect complete-resource identity.

`PDF_DECOMPILER_TIMING=1` records operation IDs and durations for request receipt, document lookup, handle release, lease release, cache deletion or process-local cleanup, serialization, response handoff, and stdio send completion. It never records paths, source labels, URLs, queries, or extracted text. The setting is diagnostic only and does not change extraction fingerprints.
