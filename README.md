# PDF Decompiler

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/pdf-decompiler.svg)](https://www.npmjs.com/package/pdf-decompiler)
[![Node.js](https://img.shields.io/badge/Node.js-22%20%7C%2024-green.svg)](package.json)
[![Docs](https://img.shields.io/badge/Docs-Website-slate.svg)](https://noobieisgod.github.io/pdf-decompiler-mcp/)

PDF Decompiler is a local-first PDF CLI, MCP server, and Agent Skill for AI agents (Claude Code, Codex, Claude Desktop, Cursor, Windsurf, VS Code, and Antigravity). It gives agents cited BM25 and hybrid search, table extraction that keeps units and headers intact, cropped page renders, local OCR, and optional claim verification. Everything runs locally on CPU under an Apache-2.0 license.

![PDF Decompiler walkthrough](docs/assets/demo-walkthrough.gif)

![Cropped visual proof showing table unit headers and year columns](docs/assets/demo-crop-proof.png)
*Cropping the exact table region lets an agent inspect `(in millions)` vs `(in thousands)` unit notes, negative parentheses, and aligned year columns that flat text extraction often detaches.*

## Why this exists

Dumping a 100-page 10-K filing or hardware manual into an LLM context window is expensive and brittle. Plain `pdftotext`-style dumps burn tens of thousands of tokens, scramble two-column prose into interleaved sentences, and strip the small `(in thousands)` note sitting three lines above a financial table. Once a number loses its column header or scale factor, the model guesses, and usually sounds confident while doing it.

Instead of feeding whole PDFs into prompts, PDF Decompiler indexes pages locally, returns compact element citations (`documentId`, `extractionFingerprint`, `elementId`, page number, and bounding box), and lets the agent pull only the paragraphs, table slices, or cropped PNGs it actually needs.

## Quick start

### CLI

Try the CLI directly with `npx` on the bundled sample report:

```bash
# Inspect structure, outline, and element counts
npx -y pdf-decompiler inspect evaluation/samples/sample-annual-report.pdf

# Cited BM25 search (compact page-level hits)
npx -y pdf-decompiler search evaluation/samples/sample-annual-report.pdf "Revenue" --page

# Read pages 1-2 as compact cited Markdown
npx -y pdf-decompiler read evaluation/samples/sample-annual-report.pdf --pages 1-2 --markdown --compact

# Render a cropped PNG around a specific bounding box (x,y,width,height)
npx -y pdf-decompiler crop evaluation/samples/sample-annual-report.pdf 1 --bbox 40,40,400,250 --out proof.png

# Verify a claim against cited element IDs (offline deterministic mode by default)
npx -y pdf-decompiler verify evaluation/samples/sample-annual-report.pdf --claim "FY2025 revenue was $42.5 million" --elements table:12:1 --provider auto
```

Replace `table:12:1` with any canonical element ID returned by `search` or `read`. Use `pdf-decompiler table <pdf> <elementId>` when you want a paginated slice of a large table with its verbatim title and column headers.

### MCP server

Print the ready-to-paste client configuration for your environment:

```bash
npx -y pdf-decompiler setup --client claude-code --allow-root ./pdfs
npx -y pdf-decompiler setup --client codex --allow-root ./pdfs
npx -y pdf-decompiler setup --client claude-desktop --allow-root ./pdfs
npx -y pdf-decompiler setup --client vscode --allow-root ./pdfs
```

For clients using `mcpServers` (Claude Desktop, Cursor, Windsurf, Antigravity), add:

```json
{
  "mcpServers": {
    "pdf-decompiler": {
      "command": "npx",
      "args": ["-y", "pdf-decompiler", "mcp", "--allow-root", "/path/to/pdfs"]
    }
  }
}
```

VS Code uses `"servers"` with `"type": "stdio"` in `.vscode/mcp.json` (see [Client Compatibility](docs/CLIENT-COMPATIBILITY.md) for client-specific details):

```json
{
  "servers": {
    "pdf-decompiler": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "pdf-decompiler", "mcp", "--allow-root", "${workspaceFolder}/pdfs"]
    }
  }
}
```

Existing setups that invoke the `pdf-decompiler-mcp` binary or launch with zero-arg stdio remain backward compatible.

### Agent Skill

If your coding agent supports skills, point it at [skills/pdf-decompiler/SKILL.md](skills/pdf-decompiler/SKILL.md). It teaches the agent to search before reading full pages, check table scale headers, fall back to `pdf_render_page` crops on dense tables or charts, and verify numbers with `pdf_verify_claim` before reporting them.

## Verifying claims (pdf_verify_claim)

Most retrieval tools stop once text leaves the parser. `pdf_verify_claim` adds a two-stage check before an agent repeats a number or derived calculation to a user.

Stage 1 runs locally in ~0 to 1 ms with zero API calls. It resolves canonical `elementIds` against the current extraction generation (catching stale or made-up IDs), checks numeric grounding, reads table scale notes such as `(in millions)` or `(in thousands)` while keeping per-share metrics like EPS exempt from table-wide scaling, handles accounting negatives like `(15.0)`, checks currencies and fiscal years, and recomputes derived arithmetic (`sum`, `difference`, `ratio`, `share %`, `% change`).

Stage 2 is strictly opt-in. Leaving `provider: "auto"` stays completely offline so excerpts never leave your machine unless you set `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` (`--allow-remote-verify`) or explicitly select a remote provider (`jev`, `gemini-decisions`, or `openai-compat`). Keeping the default offline avoids surprise network traffic, latency, and token bills during normal local runs.

Every verdict can be signed with a domain-separated HMAC-SHA256 attestation (`pdf-decompiler/verify` exports `verifyAttestation()`). You can enforce those attestations in CI or an agent stop hook using [examples/hooks/verify-claims-hook.mjs](examples/hooks/verify-claims-hook.mjs) or `pdf-decompiler gate`, failing closed on missing keys, tampered claims, or any verdict other than `"supported"`.

On the 12-case benchmark in [docs/VERIFICATION-BENCHMARK.md](docs/VERIFICATION-BENCHMARK.md) (4 positive controls and 8 adversarial traps covering wrong years, wrong units, wrong scopes, sign flips, swapped entities, and miscomputed ratios), the gate scored 12/12 precision and recall.

## Architecture, OCR, and licensing

PDF Decompiler uses Chromium PDFium WASM (`@hyzyla/pdfium`, MIT/BSD-3-Clause) paired with lazy PDF.js (`Apache-2.0`) vector path extraction. We moved off MuPDF in v4 so the runtime has zero AGPL/GPL dependencies (`npm run license:check` enforces permissive dependencies across the tree).

Moving away from MuPDF did not cost extraction accuracy. On the frozen 90-PDF blind held-out olmOCR split (421 checks), v4 PDFium + PDF.js beat v3.3 MuPDF across the board: `50.8% -> 53.2%` overall micro accuracy, `57.1% -> 62.7%` on multi-column pages, and `54.8% -> 56.7%` on tables.

For scanned pages, PDF Decompiler defaults to the Tesseract CLI when present on your system. If you want zero-Python pure-Node ONNX PP-OCR instead, install the optional peer dependency and fetch the pinned SHA-256 verified PP-OCRv5 models:

```bash
npm install onnxruntime-node
npx -y pdf-decompiler ocr install
npx -y pdf-decompiler mcp --ocr-engine onnx --allow-root ./pdfs
```

Keeping `onnxruntime-node` optional keeps the default `npx` install roughly 293 MB smaller for users who only read born-digital PDFs or already have Tesseract installed.

On the security side, local filesystem access is denied by default unless directories are passed via `--allow-root` (MCP `roots/list` workspace confinement further narrows access and never widens `--allow-root`). Remote PDF fetches enforce DNS-pinned fail-closed IPv4/IPv6 SSRF checks, parsing and rendering run inside isolated worker subprocesses with memory and wall-clock limits, and suspicious zero-opacity or tiny-font spans trigger `hidden_text_suspected` warnings for prompt-injection visibility.

## MCP Tool Surface

`SCHEMA_VERSION = "4.0.0"` exposes 10 tools over MCP stdio:

| Tool | Purpose |
| --- | --- |
| `pdf_open` | Open a local or HTTPS PDF and return a generation-bound `documentId` and `extractionFingerprint` |
| `pdf_document_info` | Return metadata, outline, element counts, warnings, and cache status (supports one-shot `source`) |
| `pdf_search` | Offline BM25, phrase, semantic, or hybrid search with compact citations by default (supports one-shot `source`) |
| `pdf_search_documents` | Ranked cited search across 2 to 8 open PDFs |
| `pdf_search_folder` | Bounded cited search across up to 32 PDFs in an allowed local directory |
| `pdf_get_pages` | Budgeted page retrieval in `markdown` or `structured` format (`detail: "compact"` cuts token usage roughly in half) |
| `pdf_get_element` | Resolve a single element or paginated table slice with verbatim `tableContext` (title, units, headers) |
| `pdf_render_page` | Render a full page or clipped `bbox` via PDFium (`png` or `jpeg`, inline or resource URI) |
| `pdf_verify_claim` | Two-stage claim verification returning `supported`, `unsubstantiated`, or `contradicted` plus optional HMAC-SHA256 attestation |
| `pdf_close` | Release open handles by `{ documentId, extractionFingerprint }` or `{ sourceId }` |

## Documentation

Full documentation and guides live at [noobieisgod.github.io/pdf-decompiler-mcp](https://noobieisgod.github.io/pdf-decompiler-mcp/) and in the repository:

- [Architecture & Canonical Contract](docs/ARCHITECTURE.md)
- [Tool & Schema Reference](docs/TOOLS.md)
- [Configuration & Environment Variables](docs/CONFIGURATION.md)
- [Privacy & Cache Lifecycle](docs/PRIVACY.md)
- [Client Compatibility](docs/CLIENT-COMPATIBILITY.md)
- [Verifiable Claim Gate Benchmark](docs/VERIFICATION-BENCHMARK.md)
- [Migration Guide (v3 -> v4)](MIGRATION.md)
- [Security Policy](SECURITY.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)
