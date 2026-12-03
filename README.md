# PDF Decompiler (`pdf-decompiler`)

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%20%7C%2024-green.svg)](package.json)

**Apache-2.0, local-first PDF evidence, cited retrieval, and verifiable claim-gate engine for AI agents — shipping as a CLI, Agent Skill, and MCP Server from one package.**

> **Why PDF Decompiler?** Dumping a 100-page financial filing or technical manual into an LLM burns tens of thousands of tokens, scrambles multi-column layouts, drops table unit headers (`(in millions)` vs `(in thousands)`), and lets agents hallucinate numbers silently.
> **PDF Decompiler** extracts bounded, coordinate-cited text, tables (with verbatim titles, units & headers), and crisp visual crops locally on CPU — and verifies agent claims with **Stage 1 local deterministic math/unit/year checks** + **Stage 2 opt-in decision models (TypeSafe AI `Jev`)** returning **HMAC-SHA256 signed attestations**.

---

## Quick Start (30 Seconds)

### 1. CLI (`npx -y pdf-decompiler`)

```bash
# Inspect structure, outline, and table counts
npx -y pdf-decompiler inspect evaluation/samples/sample-annual-report.pdf

# Cited BM25 search (compact page-level hits)
npx -y pdf-decompiler search evaluation/samples/sample-annual-report.pdf "Revenue" --page

# Read target pages as low-token cited Markdown
npx -y pdf-decompiler read evaluation/samples/sample-annual-report.pdf --pages 1-2 --markdown --compact

# Render a crisp clipped visual proof crop
npx -y pdf-decompiler crop evaluation/samples/sample-annual-report.pdf 1 --bbox 40,40,400,250 --out proof.png

# Verify a factual claim against cited PDF elements (offline deterministic by default)
npx -y pdf-decompiler verify report.pdf --claim "FY2025 revenue was $42.5 million" --elements table:12:1 --provider auto
```

### 2. MCP Server (Claude Desktop, Claude Code, Codex, Cursor, Windsurf, VS Code, Antigravity)

Generate the exact configuration snippet for your client:

```bash
npx -y pdf-decompiler setup --client claude-code --allow-root ./pdfs
npx -y pdf-decompiler setup --client codex --allow-root ./pdfs
npx -y pdf-decompiler setup --client claude-desktop --allow-root ./pdfs
npx -y pdf-decompiler setup --client vscode --allow-root ./pdfs
```

Or add directly to your MCP config (`claude_desktop_config.json`, `.cursor/mcp.json`, Windsurf, Antigravity):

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

For **VS Code** (`.vscode/mcp.json`), use `"servers"` with `"type": "stdio"` (see [Client Compatibility](docs/CLIENT-COMPATIBILITY.md)):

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

*(Backward compatible: `pdf-decompiler-mcp` bin alias and zero-arg stdio launch continue to work unchanged.)*

### 3. Agent Skill

Install the included [Agent Skill](skills/pdf-decompiler/SKILL.md) so coding agents automatically prefer low-token cited retrieval, check table units, escalate to visual crops, and run `pdf_verify_claim` before presenting high-stakes numbers.

---

## Verifiable Claim Gate (`pdf_verify_claim`)

Enterprise and high-stakes workflows cannot rely on unverified LLM summaries. **PDF Decompiler v4.0** ships an opt-in, harness-enforceable **Verifiable Claim Gate**:

1. **Stage 1 — Local Deterministic Gate (~0–1 ms, 0 API tokens, offline by default):** Resolves cited canonical `elementIds` from the exact extraction generation (rejecting stale/fabricated IDs), verifies numeric grounding, resolves table unit notes (`(in thousands/millions/billions)`), checks accounting-negative signs `(15.0)`, validates years/periods, and checks derived arithmetic (`sum`, `difference`, `ratio`, `share %`, `% change`).
2. **Stage 2 — Pluggable Remote Decision Models (Explicit Opt-In Only):** Supports **TypeSafe AI `Jev`** (`TYPESAFE_API_KEY`, evaluating 4 parallel calibrated `noul` probabilities in ~160 ms), plus `gemini-decisions` and `openai-compat` adapters. **Privacy by default:** `provider: "auto"` stays strictly offline deterministic unless `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` (`--allow-remote-verify`) is explicitly enabled or a remote `provider` (`"jev"`, `"gemini-decisions"`, `"openai-compat"`) is explicitly passed.
3. **Cryptographic Attestation & Harness Enforcement:** Every verdict is signed with domain-separated **HMAC-SHA256** (`pdf-decompiler/verify` exports `verifyAttestation()`). Pair with the included [Stop Hook](examples/hooks/verify-claims-hook.mjs) or `pdf-decompiler gate` to fail closed on missing keys, invalid signatures, `claimSha256` mismatches, or `verdict !== "supported"`.

**Controlled 12-Case Benchmark ([docs/VERIFICATION-BENCHMARK.md](docs/VERIFICATION-BENCHMARK.md)):** `12/12` (`100%` precision & recall across 4 positive controls + 8 adversarial wrong-year, wrong-unit, wrong-scope, sign-flip, swapped-entity, and miscomputed-ratio traps; `5/8` traps short-circuited locally in `0–1 ms` with `0` API tokens).

---

## Extraction, OCR & Permissive Apache-2.0 Architecture

- **100% Permissive Stack (`Apache-2.0`):** Powered by Chromium **PDFium WASM** (`@hyzyla/pdfium`, MIT/BSD-3-Clause) + **PDF.js** (`Apache-2.0`) lazy CTM vector path extraction — **zero AGPL/GPL runtime dependencies** (`npm run license:check` enforces permissive-only licenses).
- **Verified Extraction Parity:** On the frozen 90-PDF blind held-out olmOCR split (`421` checks), v4.0 PDFium + PDF.js (`rev 41`) improved over v3.3 MuPDF (`rev 39`) across every category: `50.8% -> 53.2%` overall micro (`+2.4 pp`), `57.1% -> 62.7%` multi-column (`+5.6 pp`), and `54.8% -> 56.7%` tables (`+1.9 pp`).
- **Local OCR (Tesseract + Optional Pure-Node ONNX PP-OCR):** Uses Tesseract CLI by default. To opt into zero-Python CPU PP-OCR without inflating the default install (~293 MB saved), install the optional `onnxruntime-node` peer dependency and fetch the pinned SHA-256 verified PP-OCRv5 models:
  ```bash
  npm install onnxruntime-node
  npx -y pdf-decompiler ocr install
  npx -y pdf-decompiler mcp --ocr-engine onnx --allow-root ./pdfs
  ```
- **Security & Isolation:** Deny-by-default local root allowlists (with MCP `roots/list` workspace confinement that never widens `--allow-root`), DNS-pinned fail-closed IPv4/IPv6 HTTPS SSRF protection, isolated parser/render worker subprocesses with memory/wall-clock termination, and `hidden_text_suspected` prompt-injection diagnostics.

---

## MCP Tool Surface

`SCHEMA_VERSION = "4.0.0"` — 10 composable tools:

| Tool | Purpose |
| --- | --- |
| `pdf_open` | Open a local or HTTPS PDF and return generation-bound `documentId` + `extractionFingerprint` |
| `pdf_document_info` | Return metadata, outline, counts, warnings, and cache status (supports one-shot `source`) |
| `pdf_search` | Offline inverted-index BM25, phrase, semantic, or hybrid search with compact citations by default (supports one-shot `source`) |
| `pdf_search_documents` | Ranked cited search across 2–8 open PDFs (supports compact & page modes) |
| `pdf_search_folder` | Bounded cited search across up to 32 PDFs in an allowed local directory |
| `pdf_get_pages` | Budgeted cited page retrieval in `markdown` or `structured` (`detail: "compact"` saves ~50% tokens) |
| `pdf_get_element` | Resolve a single element or paginated table slice with verbatim `tableContext` (title, units, headers) |
| `pdf_render_page` | Pooled, clipped PDFium visual proof rendering (`png`/`jpeg`, inline or resource URI) |
| `pdf_verify_claim` | Offline-first Claim Gate + opt-in Stage 2 decision models returning `supported`/`unsubstantiated`/`contradicted` + signed HMAC-SHA256 attestation |
| `pdf_close` | Release handles by `{ documentId, extractionFingerprint }` or `{ sourceId }` alone |

---

## Documentation

- [Architecture & Canonical Contract](docs/ARCHITECTURE.md)
- [Tool & Schema Reference](docs/TOOLS.md)
- [Configuration & Environment Variables](docs/CONFIGURATION.md)
- [Privacy & Cache Lifecycle](docs/PRIVACY.md)
- [Client Compatibility](docs/CLIENT-COMPATIBILITY.md)
- [Verifiable Claim Gate Benchmark](docs/VERIFICATION-BENCHMARK.md)
- [Migration Guide (v3 -> v4)](MIGRATION.md)
- [Security Policy](SECURITY.md) & [Third-Party Notices](THIRD_PARTY_NOTICES.md)
- [Changelog](CHANGELOG.md)
