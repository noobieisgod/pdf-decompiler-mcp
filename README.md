# PDF Decompiler MCP

Local PDF MCP server for cited search, tables, and OCR.

[**Try the demo**](#see-it-work-before-installing) · [**Install v3.3.0**](#install-v330-on-windows)

Search PDFs from a Model Context Protocol (MCP) client and retrieve the pages, table cells, or image crops that support an answer. Each citation identifies the source page and can include a bounding box so you can check the evidence in the PDF.

## See it work before installing

What was Northwind Instruments' FY2024 consolidated net income? The offline demo searches a [fictional annual report](evaluation/samples/sample-annual-report.pdf), reads the relevant table, and renders a crop. Page 14 shows **$128.4 million**, with the title, units, year, and row visible together. Page 6 reports a different figure for a single segment in thousands.

![PDF source crop showing Northwind Instruments consolidated net income of 128.4 million USD in the 2024 column](docs/assets/demo-crop-proof.png)

[Watch the full walkthrough](docs/assets/demo-walkthrough.gif) or run it with Node.js 22 or 24:

```powershell
git clone https://github.com/noobieisgod/pdf-decompiler-mcp.git
cd pdf-decompiler-mcp
npm ci
node examples/demo-verified-citations.mjs
```

## Install v3.3.0 on Windows

Install Node.js 22 or 24, then open a regular **Command Prompt (`cmd.exe`)** (no administrator prompt or repo checkout needed). The server denies local file access until you pass at least one `--allow-root` folder. Replace `C:\Users\You\Documents\My PDFs` with your PDF folder (paths with spaces work inside quotes; do not add a trailing `\` before the closing quote).

```cmd
npm install -g "https://github.com/noobieisgod/pdf-decompiler-mcp/releases/download/v3.3.0/pdf-decompiler-mcp-3.3.0.tgz"
```

After registration, your client starts the server automatically when needed — no terminal needs to stay open.

**Codex (CLI and Desktop).** Register the installed server in Command Prompt, then start a new Codex CLI session or restart Codex Desktop to confirm discovery:

```cmd
codex mcp add pdf-decompiler-mcp -- pdf-decompiler-mcp.cmd --allow-root "C:\Users\You\Documents\My PDFs"
```

**Antigravity (CLI and Desktop).** Reuse the same installed server with `agy` (writes `%USERPROFILE%\.gemini\config\mcp_config.json`, shared with Antigravity Desktop):

```cmd
agy mcp add pdf-decompiler-mcp -- pdf-decompiler-mcp.cmd --allow-root "C:\Users\You\Documents\My PDFs"
```

Or merge this entry into the existing `"mcpServers"` object in `%USERPROFILE%\.gemini\config\mcp_config.json` (in Antigravity Desktop, open **Customizations → Installed → MCP Servers → Copy Config File Path**):

```json
{
  "mcpServers": {
    "pdf-decompiler-mcp": {
      "command": "pdf-decompiler-mcp.cmd",
      "args": [
        "--allow-root",
        "C:\\Users\\You\\Documents\\My PDFs"
      ]
    }
  }
}
```

**Claude Code.** Reuse the same installed server:

```cmd
claude mcp add pdf-decompiler-mcp -- pdf-decompiler-mcp.cmd --allow-root "C:\Users\You\Documents\My PDFs"
```

**Claude Desktop.** Download the [Windows x64 MCPB preview](https://github.com/noobieisgod/pdf-decompiler-mcp/releases/download/v3.3.0/pdf-decompiler-mcp-3.3.0.mcpb), install it under **Settings → Desktop app → Extensions → Advanced settings → Install Extension**, and choose only the PDF folders it needs. The bundle passed automated Windows unpack, `doctor`, and stdio checks. Manual Codex Desktop, Antigravity Desktop, and Claude Desktop UI checks and clean-machine MCPB validation remain pending. [Client compatibility and test steps](docs/CLIENT-COMPATIBILITY.md)

Optional preflight check in Command Prompt:

```cmd
pdf-decompiler-mcp.cmd doctor --cache-mode none --allow-root "C:\Users\You\Documents\My PDFs"
```

For other setups, follow the clone and install steps above and start the server with `node src/index.mjs --allow-root <directory>`. Windows Node 22 and 24 are the release targets. Linux and macOS receive best-effort CI coverage. [Release downloads and checksums](https://github.com/noobieisgod/pdf-decompiler-mcp/releases/tag/v3.3.0)

## Search, read, and verify PDFs

1. Open a local PDF with `pdf_open`. Get a document ID and an extraction fingerprint for subsequent calls.
2. Use `pdf_search` to find cited passages or `pdf_search_documents` to search across open PDFs. Read the relevant pages or table cells with `pdf_get_pages` or `pdf_get_element`.
3. When the exact layout matters, use `pdf_render_page` to view a bounded source crop. Close the document with `pdf_close`.

Install Tesseract and put it on `PATH` to read scanned PDFs. RapidOCR is an opt-in offline CPU provider with a separate Python setup. [OCR and server configuration](docs/CONFIGURATION.md)

### Eight composable tools

| Tool | Purpose |
| --- | --- |
| `pdf_open` | Open a PDF and prepare it for retrieval |
| `pdf_document_info` | Inspect document, extraction, OCR, and cache status |
| `pdf_search` | Find cited evidence in one document |
| `pdf_search_documents` | Search across open documents |
| `pdf_get_pages` | Read selected pages as structured content or Markdown |
| `pdf_get_element` | Resolve an element or read a selected table range |
| `pdf_render_page` | Render a page or crop as an inline image or resource |
| `pdf_close` | Release an open document handle |

See the [tool reference](docs/TOOLS.md) for inputs, response budgets, citations, and errors.

## Local processing and privacy

PDF parsing, OCR, indexing, and caching run locally. The server sends no telemetry. Your MCP client may send excerpts, tables, or images to its model provider. Review the [privacy and cache guide](docs/PRIVACY.md) and [security model](SECURITY.md) before opening sensitive PDFs.

## Documentation and project resources

- [Configuration](docs/CONFIGURATION.md), [architecture](docs/ARCHITECTURE.md), and [client compatibility](docs/CLIENT-COMPATIBILITY.md)
- [Benchmark methods and results](docs/BENCHMARKING.md), [evaluation fixtures](evaluation/README.md), and [retrieval evaluation](docs/MCP-RETRIEVAL-EVALUATION.md)
- [Changelog](CHANGELOG.md), [migration guide](MIGRATION.md), and [roadmap](ROADMAP.md)
- [Contributing and validation](CONTRIBUTING.md) and [support and public PDF feedback](SUPPORT.md)

[AGPL-3.0-only](LICENSE) · [Notices](NOTICE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Licensing and MuPDF Corresponding Source](docs/PROVENANCE.md)
