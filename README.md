# PDF Decompiler MCP

[![Windows CI](https://github.com/noobieisgod/PDF-Decompiler-MCP/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/noobieisgod/PDF-Decompiler-MCP/actions/workflows/ci.yml)

### Secure PDF evidence your AI agent can actually verify.

PDF Decompiler MCP is a security-first, local-first PDF intelligence server for agents. It turns large PDFs into searchable text, structured tables, OCR, visual evidence, and page-level citations.

Most PDF tools dump a document into model context. PDF Decompiler returns only the evidence your agent asks for, protects local files with explicit access roots, and escalates to selected images only when text is not enough.

Local-first describes this MCP server, not necessarily the entire AI stack. Your MCP client may send returned text, tables, images, names, financial details, or other document content to its configured language-model provider. For end-to-end local processing, use a client backed by a local model. Otherwise, review the client's and model provider's data controls before opening sensitive PDFs.

## What it does

- Search a PDF without loading every page into model context.
- Retrieve cited paragraphs, headings, tables, links, annotations, and Markdown with exact bounding boxes.
- Start in low-token text mode, then request bounded crops or page renders only when visual verification is needed.
- Read image-only scans locally with Tesseract or opt-in RapidOCR.
- Keep PDF parsing, OCR, indexing, and cache storage local with no server telemetry.
- Handle large documents with hard budgets and resumable cursors.

For most users, setup is three steps: install the server, run `doctor`, and connect one desktop app. The technical model, cache, security, and retrieval contracts remain documented below for users who need them.

## See it work before installing

Below is a real offline stdio run on the bundled 24-page original sample report ([`evaluation/samples/sample-annual-report.pdf`](evaluation/samples/sample-annual-report.pdf)) for a normal user question where units and adjacent years are easy to confuse:

> **Prompt:** *"What was Northwind Instruments' FY2024 consolidated net income in USD millions, and how can I verify the row, column, and units?"*
>
> **Exact verified answer:** **\$128.4 million** (physical page 14, `table:14:1`; FY2022 = \$84.5M, FY2023 = \$109.2M).
>
> **Why the second-best hit would mislead:** `pdf_search("Net income")` also surfaces page 6 (`table:6:1`), which reports Industrial Sensors *segment* net income (\$44,900) in **USD thousands** before corporate overhead and taxes. Reading the aligned table and inspecting the bounded page-14 crop shows the consolidated title, `(in USD millions)` units, all three year columns, and the exact `Net income` row at a glance.

![Self-serve verified citation walkthrough](docs/assets/demo-walkthrough.gif)

Run the exact demo locally from a checkout (or pass your own PDF path as an argument):

```powershell
npm ci
node examples/demo-verified-citations.mjs
```

The standalone cropped proof image returned by `pdf_render_page` is saved at [`docs/assets/demo-crop-proof.png`](docs/assets/demo-crop-proof.png).

## Requirements

- Node.js 22 or 24.
- Windows 10/11 (Older versions remain untested)
- npm 10 or newer.
- Optional Tesseract executable on `PATH` for OCR.
- Optional RapidOCR Python environment with local PP-OCRv6 Small model files.
- Optional `@huggingface/transformers@4.2.0` peer dependency for semantic retrieval.

Windows release checks run on Node.js 22 and 24. GitHub Actions runs macOS and Linux tests in a separate best-effort workflow.

## Quick Windows install

IMPORTANT: PDF Decompiler MCP can access only files inside directories configured with `--allow-root` by default. Add every directory the client needs, or requests outside those roots will be denied. The `--unrestricted-local-access` flag or `PDF_DECOMPILER_UNRESTRICTED_LOCAL_ACCESS=true` grants broad local-file access and should be enabled only intentionally. Configured deny roots still take precedence.

Install Node.js, then run these PowerShell commands. Replace `C:\Documents\PDFs` with the folder you want to give the server access to. [Node.js 24.x Windows MSI](https://nodejs.org/download/release/latest-v24.x/)

```powershell
npm.cmd install --global "https://github.com/noobieisgod/pdf-decompiler-mcp/releases/download/v3.2.0/pdf-decompiler-mcp-3.2.0.tgz"
(Get-Command pdf-decompiler-mcp.cmd).Source
pdf-decompiler-mcp.cmd doctor --cache-mode none --allow-root "C:\Documents\PDFs"
```

The path command prints the installed executable location. Use it if a desktop app cannot find `pdf-decompiler-mcp.cmd` by name. The `doctor` command checks startup, cache initialization, and Tesseract availability.

For image-only scans, install Tesseract and restart the desktop app so it picks up the updated `PATH`. Run `tesseract --version` in a new PowerShell session to confirm installation.

```powershell
winget install --id UB-Mannheim.TesseractOCR --exact --source winget --accept-package-agreements --accept-source-agreements
```

The 3.3.0 candidate also supports RapidOCR as an opt-in offline CPU provider. Supply the Python executable that has RapidOCR, ONNX Runtime, and the local detector, recognizer, and angle classifier. Tesseract remains the default. [OCR configuration](docs/CONFIGURATION.md)

## Connect a Windows desktop app

### Codex mode in the ChatGPT desktop app

Use Codex mode for this local STDIO server. Ordinary Chat mode does not expose local STDIO MCP tools. Codex mode in the ChatGPT desktop app, Codex CLI, and the Codex IDE extension share the same MCP configuration.

1. Complete the Quick Windows install above.
2. Open **Settings**, select **MCP servers**, then select **Add server**.
3. Enter `pdf-decompiler-mcp`, choose **STDIO**, and use `pdf-decompiler-mcp.cmd` as the command.
4. Add `--allow-root` and the absolute folder containing your PDFs as arguments, for example `C:\Documents\PDFs`.
5. Save the server, select **Restart**, switch to **Codex**, then type `/mcp` in a new task to confirm that the server's tools are available.

You can configure the same server from Codex CLI instead:

```powershell
codex mcp add pdf-decompiler-mcp -- pdf-decompiler-mcp.cmd --allow-root "C:\Documents\PDFs"
```

That command writes the shared ChatGPT, Codex CLI, and Codex IDE MCP configuration automatically. The equivalent manual `config.toml` entry is:

```toml
[mcp_servers.pdf_decompiler]
command = "pdf-decompiler-mcp.cmd"
args = ["--allow-root", "C:\\Documents\\PDFs"]
```

See the official [ChatGPT and Codex MCP guide](https://learn.chatgpt.com/docs/extend/mcp). ChatGPT web cannot launch this local STDIO server directly.

### Claude Windows desktop app

The preview MCPB bundles Windows x64 dependencies. Its server passed protocol checks, and installation in Claude Desktop is unverified.

1. Download [`pdf-decompiler-mcp-3.2.0.mcpb`](https://github.com/noobieisgod/pdf-decompiler-mcp/releases/download/v3.2.0/pdf-decompiler-mcp-3.2.0.mcpb).
2. In **Settings → Desktop app**, manage **Extensions**, then open **Advanced settings**. In older layouts, open **Extensions** directly from **Settings**.
3. Select **Install Extension**, choose the downloaded MCPB file, and select the folders Claude may access when prompted.
4. Start a new conversation. If the tools do not appear, fully quit and reopen Claude Desktop, then check the **Connectors** menu beside the chat input.

Claude Desktop supplies the Node.js runtime for MCPB extensions. Tesseract remains optional and is needed only for OCR. See Claude's official [local MCP server guide](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

## Install from source

```powershell
git clone https://github.com/noobieisgod/PDF-Decompiler-MCP.git
cd PDF-Decompiler-MCP
npm ci
npm test
node src/index.mjs --allow-root C:\path\to\pdfs
```

The server uses stdio. Protocol messages are written to stdout and diagnostics are restricted to stderr.

## Eight composable tools

| Tool | Purpose |
|---|---|
| `pdf_open` | Validate, decompose, index, resume, or load an exact PDF generation. |
| `pdf_document_info` | Report metadata, decomposition, diagnostics, cache state, leases, and resource lifetime. |
| `pdf_search` | Search with deterministic BM25, exact phrase matching, optional semantic retrieval, or reciprocal-rank fusion. |
| `pdf_search_documents` | Rank cited keyword or phrase matches across two to eight open PDFs. |
| `pdf_get_pages` | Return selected cited elements as structured data or Markdown in text, balanced, or fidelity mode under explicit budgets. |
| `pdf_get_element` | Resolve one element, including bounded table slices, only in its expected extraction generation. |
| `pdf_render_page` | Render a bounded page or crop as PNG or JPEG, returned inline only by explicit request. |
| `pdf_close` | Release an open document and optionally delete its persistent generation. |

Every successful tool result uses the same structured envelope:

```json
{
  "schemaVersion": "3.0.0",
  "operation": "pdf_search",
  "documentId": "doc_<sha256>",
  "extractionFingerprint": "<sha256>",
  "data": {},
  "citations": [],
  "warnings": [],
  "diagnostics": null,
  "omissions": [],
  "budget": null,
  "completion": {
    "documentComplete": true,
    "requestedScopeComplete": true,
    "resultComplete": true
  },
  "nextCursor": null
}
```

The server also returns a bounded compact text fallback. Every returned element has a citation containing its document, extraction generation, page, element ID, and location when available. The common envelope is the sole owner of citations, warnings, diagnostics, omissions, budget, completion, and continuation. Generated schemas are in [`schemas/`](schemas/), and the complete contract is in [`docs/TOOLS.md`](docs/TOOLS.md).

The legacy `extract_pdf_content` tool has been removed and is not aliased. See [`MIGRATION.md`](MIGRATION.md) for side-by-side workflows, renamed settings, client examples, and cases that no longer have a one-call equivalent.

## Document and generation identity

`documentId` is derived from exact PDF bytes. `extractionFingerprint` binds the schema version, extractor version, deterministic dependency fingerprint, OCR policy, and relevant configuration. Element IDs are stable only when all of those inputs and deterministic dependency behavior remain unchanged.

Every element, citation, asset, render, canonical export, and `pdf-decompiler://` resource URI carries the extraction fingerprint. A reference from another generation returns a structured stale-reference error. Active cached generations are immutable and protected by leases during retrieval, rendering, rebuilds, deletion, and eviction.

Canonical format version 4 and extraction revision 38 preserve displayed-page geometry, recover tagged table cells, order native vertical Japanese columns, and support optional RapidOCR and ruled scanned-table extraction. Earlier extraction caches are regenerated. Public bboxes use PDF points after CropBox and rotation, with a top-left origin. Link text is string or null, internal destinations are structured, and annotation subtype, content, geometry, authorship, dates, color, flags, and reply provenance are retained where available. Blocks represent headings, text, ordered or unordered lists, and code independently from native or OCR origin. Image-region OCR references its canonical figure. Page OCR reports accepted, partial, rejected, or not-attempted region status, and rejected text is not indexed or returned. Reading-order, table, OCR-confidence, and link-overlap thresholds are internal heuristics.

Raster and vector content share one bounded PDF.js operator inspection. Vector bounds may be conservative and are labeled exact, approximate, or unknown. Meaningful vector-only pages are never blank. Uncertain visual pages emit `visual_unknown` and expose a deferred, budgeted, generation-bound render without eager full-page rendering during decomposition.

Malformed input returns one enumerated sanitized `PDF_*` parser code. Worker rejection, exception, timeout, crash, missing output, malformed output, and stderr noise are contained without exposing raw parser details.

## Partial decomposition and budgets

`pdf_open` can decompose selected page intervals. The document remains partial until its extraction cursor processes every missing interval, while `resultComplete` remains true because the open response itself is not retrieval pagination. Search and retrieval operate on the available generation without pretending omitted pages were processed.

Hard limits apply to document bytes, page counts, page selection, wall-clock processing, subprocess output, response bytes, rendered pages, image dimensions, and decompressed output at page boundaries. The server samples aggregate worker-tree working set and requests tree termination on threshold violations. Linux additionally applies `prlimit --as` per process where available. Aggregate sampling is best effort and can miss short peaks. Diagnostics report both enforcement classes.

Result budgets cover estimated text tokens, complete wire-response bytes, pages, text blocks, tables, figures, rendered pages, and image dimensions. UTF-8 bytes and estimated tokens are measured and enforced independently over the complete MCP response, including protocol reserve. Multi-page retrieval allocates space in deterministic round-robin order. It performs bounded fragment preflight followed by exact final serialization and deterministic reduction if required. Oversized items are omitted with diagnostics and a continuation cursor only when future progress remains.

Cursors are versioned, base64url encoded, expire, and are authenticated with an HMAC key identified by `kid`. They bind the document, extraction generation, operation, normalized arguments, search-query digest, page order, fair-allocation positions, format, table detail, filters, budgets, and relevant serializer versions. Version 3 page cursors carry only the bounded non-sensitive selectors required for cursor-only `pdf_get_pages` continuation. Payloads contain no plaintext query, path, document metadata, Markdown bytes, or extracted content. Cursors are signed, not encrypted. Key rotation may retain the previous key deliberately or retire it and invalidate outstanding cursors.

Completion fields are independent. `documentComplete` means every PDF page is canonical. `requestedScopeComplete` means the pages or regions requested by the operation are canonical. `resultComplete` means the current retrieval cursor chain has no remaining fragments. A fully extracted page with additional retrieval output therefore reports true, true, false.

## Retrieval

BM25 full-text retrieval is local, deterministic, available offline, and indexes normalized element text, positions, metadata, and outline entries.

`pdf_get_pages` defaults to structured output. With `outputFormat: "markdown"`, paged Markdown appears once in `structuredContent.data.markdown`. Set `citationDetail: "compact"` to keep exact element references and bounding boxes while sharing the document and extraction identifiers across citations. Tables may use compact previews. `pdf_get_element.tableSelection` uses one-based inclusive row and column ranges for bounded full-table retrieval, with optional repeated canonical header context across continuations.

For `pdf_search`, use short phrases likely to appear in the PDF. Set `citationDetail: "compact"` to fit more hits in a tight response budget. [Search options](docs/TOOLS.md#pdf_search)

For a single table value, pass the table's element ID and a selection such as `{"rowStart":5,"rowEnd":5,"columnStart":2,"columnEnd":3}`. This returns the label and value in those columns with their cell boxes and matching header context.

A complete-document Markdown resource is available for complete generations. It always uses full tables, is generated atomically, and is checksum verified before publication. Configurable hard bounds cover bytes, serialization time, working buffer, elements, table rows, table cells, and derived-cache entry size. Complete exports fail rather than truncate. Their serializer fingerprint contains only settings that affect full-export bytes or security, so a Markdown-only change does not repeat canonical extraction and compact preview tuning does not invalidate an unchanged full export.

Semantic and hybrid retrieval are optional and disabled by default. The implementation pins the FP32 `onnx-community/all-MiniLM-L6-v2-ONNX` model, exact repository commit, ONNX and tokenizer files, checksums, 384-dimensional mean pooling, and L2 normalization. It does not claim q8 quantization. If the optional package, model files, download, or loading is unavailable, search returns BM25 results with a warning. Hybrid mode uses reciprocal-rank fusion with `k = 60`. See [`docs/SEMANTIC-MODEL.md`](docs/SEMANTIC-MODEL.md) for the immutable artifact manifest and licenses.

## Local-file security

Local access is denied by default until at least one allow root is configured. Paths are resolved to canonical real paths before policy evaluation. Deny roots take precedence over allow roots. Traversal, symlink and junction escapes, device and special paths, Windows reserved names, alternate data streams, and unauthorized UNC paths are rejected. Windows path comparison normalizes drive-letter case and separators.

Configure roots with repeated CLI values:

```powershell
node src/index.mjs --allow-root C:\documents D:\reports --deny-root C:\documents\private
```

Unrestricted local access requires the explicit `--unrestricted-local-access` flag or corresponding environment setting. UNC access requires a separate explicit opt-in. HTTPS loading rejects credentials, non-HTTPS schemes, special or private network ranges, prohibited IPv6 transition ranges, overlong redirects, oversized responses, and DNS rebinding by connecting only to the addresses validated for each redirect.

The server sends no telemetry and does not call an AI service. Content returned through MCP leaves the server's trust boundary and is then governed by the MCP client's configuration and the selected model provider. Use a local-model client when document content must remain on the machine. Details and threat boundaries are in [`SECURITY.md`](SECURITY.md) and [`docs/PRIVACY.md`](docs/PRIVACY.md).

## Cache modes and privacy

| Mode | Behavior | Resource URI lifetime |
|---|---|---|
| `persistent` | Content-addressed immutable generations survive restarts. | Until that generation is deleted, evicted, corrupted, or administratively unavailable. |
| `ephemeral` | Owner-restricted process-local working state supports the multi-call API. | While the owning process and document state remain active. |
| `none` | No reusable persistent cache; each open document retains only isolated process-local state. | Until that document closes or the owning process ends. |

No-cache mode never writes document data into the persistent cache tree. Closing one document does not delete another document's temporary state. Process shutdown and unrecoverable failures clean local state, and startup cleanup removes abandoned process directories only when ownership and age can be validated.

Persistent generations use atomic staging and replacement, hashes, corruption recovery, locks, leases, configurable retention, size-bounded LRU eviction, and active-document protection. Cache status reports the location, permission result, retention, size limit, and stored data classes. On supported POSIX systems directories use mode `0700` and files `0600`; Windows uses owner ACLs through `icacls`. Shared roots are rejected by default and require an explicit opt-in, but each OS user still receives a separate namespace.

Every successful `pdf_open` returns a distinct process-local `sourceId` and safe descriptor, even when byte-identical opens share canonical data. `pdf_close(sourceId)` releases only that handle. The final handle prevents new work, waits for existing operations, releases the generation lease, and then removes process-local state. Source descriptors never affect canonical identity, indexes, citations, resources, or cache keys.

The cache can contain original PDFs, extracted text, images, renders, Markdown exports, indexes, metadata, and embeddings. Review backup policy and enable full-disk encryption where document sensitivity requires it. [`docs/PRIVACY.md`](docs/PRIVACY.md) lists exactly what is stored, retention behavior, deletion semantics, and verification limits.

## Image delivery and resources

The selected MCP SDK and protocol do not negotiate a generic inline-image capability. `imageDelivery: "auto"` therefore returns an immutable read-only resource link plus a textual URI fallback. `imageDelivery: "inline"` is an explicit caller choice and remains bounded by response and image budgets. `imageDelivery: "resource"` always returns the URI.

Old resource URIs are never silently regenerated under another extraction fingerprint. Structured errors distinguish closed documents, expired process-local state, deleted or evicted generations, stale fingerprints, corrupt generations, and missing assets.

## Configuration

CLI options:

```text
--allow-root <dir...>
--deny-root <dir...>
--cache-mode persistent|ephemeral|none
--cache-directory <dir>
--unrestricted-local-access
--allow-unc
--debug
```

Environment variables use the `PDF_DECOMPILER_` prefix. Root lists are JSON arrays. Numeric values are validated as finite positive limits before the server starts. `PDF_DECOMPILER_TIMING=1` adds sanitized operation and stdio phase durations to stderr without logging paths, labels, queries, or extracted content. See [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) for every variable, default, precedence rule, and security implication.

## Development and validation

```powershell
npm ci
npm run fixtures:generate
npm run fixtures:verify
npm run schemas:generate
npm test
$env:PDF_DECOMPILER_TEST_OCR='1'; npm run test:ocr
npm run test:local-pdfs
npm run check
npm run docs:check
npm run license:check
npm audit --audit-level=high
npm run benchmark
npm run package:verify -- artifacts\package-verification
```

Forty-seven deterministic fixtures are generated from source with hashes, intended features, expected classifications, geometry requirements, warnings, errors, and licensing metadata. They contain no third-party document content.

The [`evaluation/`](evaluation/) corpus adds two licensed real-world PDFs covering biography, photographs, OCR, technical documentation, screenshots, code, links, and tables. TSMC's 94-page 2024 Annual Report is referenced as a download-only third sample because its site terms do not grant republication rights. Download it from the official page and save it as `evaluation/pdfs/Heavy Test One.pdf`, then run `npm run test:local-pdfs`. All evaluation PDFs remain excluded from npm and MCPB packages.

CI requires Node.js 22 and 24 on Windows for extraction, geometry, security, cache, packaging, MCP, and available OCR validation. macOS, Linux, and remote Linux OCR jobs remain configured as best-effort coverage. Unexecuted platform-specific behavior is reported as unverified. Tests run only where the host supports drive casing, UNC paths, symlinks, junctions, ACLs, permission denial, process monitoring, and atomic filesystem semantics.

The official MCP TypeScript client 2.4.0 passes the automated protocol suite. Codex app-server 0.144.4 exercised the packaged server over stdio. See the tested behaviors and desktop UI limitations in [`docs/CLIENT-COMPATIBILITY.md`](docs/CLIENT-COMPATIBILITY.md).

Benchmark output reports one observed cold open, warm open, and search measurement with fixture and runtime details. It does not claim a median or universal latency, accuracy, or token savings. See [`docs/BENCHMARKING.md`](docs/BENCHMARKING.md).

## Packaging and release status

GitHub Releases currently provides the v3.2.0 tarball and Windows x64 MCPB preview. The 3.3.0 candidate builds locally as `pdf-decompiler-mcp-3.3.0.tgz` and `pdf-decompiler-mcp-3.3.0.mcpb`, with SHA-256 checksums and an SPDX SBOM. Full benchmarks and manual desktop verification are release gates. `package.json` remains private. npm registry publication requires separate authorization and a name ownership check.

See [`docs/PROVENANCE.md`](docs/PROVENANCE.md) for the ownership confirmation and MuPDF source archive, and [`docs/RELEASE.md`](docs/RELEASE.md) for release verification.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- [`docs/TOOLS.md`](docs/TOOLS.md)
- [`docs/CONFIGURATION.md`](docs/CONFIGURATION.md)
- [`docs/PRIVACY.md`](docs/PRIVACY.md)
- [`docs/CLIENT-COMPATIBILITY.md`](docs/CLIENT-COMPATIBILITY.md)
- [`docs/BENCHMARKING.md`](docs/BENCHMARKING.md)
- [`docs/COMPETITIVE-LANDSCAPE.md`](docs/COMPETITIVE-LANDSCAPE.md)
- [`docs/AGENT-WORKFLOW-EVALUATION.md`](docs/AGENT-WORKFLOW-EVALUATION.md)
- [`docs/PROMOTION-READINESS.md`](docs/PROMOTION-READINESS.md)
- [`examples/demo-verified-citations.mjs`](examples/demo-verified-citations.mjs)
- [`evaluation/README.md`](evaluation/README.md)
- [`SECURITY.md`](SECURITY.md)
- [`MIGRATION.md`](MIGRATION.md)
- [`CHANGELOG.md`](CHANGELOG.md)
- [`CONTRIBUTING.md`](CONTRIBUTING.md)
- [`SUPPORT.md`](SUPPORT.md)
- [`ROADMAP.md`](ROADMAP.md)

## License

The repository declares `AGPL-3.0-only`. Publication and any statement that relicensing is complete remain blocked until the provenance review supports that conclusion. See [`LICENSE`](LICENSE), [`NOTICE`](NOTICE), and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
