# Client Compatibility

Launching a process is not sufficient for a compatibility claim. Validation covers tool discovery, input schemas, structured content, compact text fallback, inline images, resource links, large bounded results, cursors, partial decomposition, errors and warnings, shutdown, and protocol-clean stdio.

| Client | Version | Date | Platform | Level | Evidence |
|---|---|---|---|---|---|
| Official MCP TypeScript client | 2.4.0 | 2026-11-28 | Windows build 26200.9974, Node 22.23.5 and 24.14.1 | Automated | Discovery, tool schemas, structured content, bounded Markdown fallback, errors, resources, bounded inline images, cursors, partial work, stdio, and shutdown pass the repository tests |
| MCP Inspector CLI | 2.0.0 | 2026-08-01 | Windows build 26200.8655, Node 24.14.1 | Partial automated | JSON `tools/list` succeeded over stdio for the tool set at the tested revision. Interactive image, resource, large-result, and shutdown UI behavior is untested |
| 2025-era raw stdio client | Protocol 2025-06-18 | 2026-08-02 | Windows build 26200.8655, Node 22.23.1 and 24.14.1 | Automated | Capability-free initialization, protocol-clean stdout, and clean shutdown pass `test/server-smoke.test.mjs` |
| Claude Desktop | Unavailable | 2026-11-28 | Windows x64 | Untested | The bundle validated and its server ran through Codex, while Claude Desktop installation and UI behavior remain unverified |
| Codex app-server | codex-cli 0.144.4 | 2026-11-28 | Windows build 26200.9974, Node 24.14.1 | Partial automated | The prior packaged server exposed tool schemas and passed partial extraction, compact Markdown, a bounded continuation, inline PNG, resource read, structured error, and clean shutdown. Desktop UI behavior remains unverified |

`automated` means a repeatable repository test. `manual` means all relevant behaviors were exercised by a person and recorded. `partial` lists the exact subset tested. `untested` makes no compatibility claim.

Before claiming compatibility with a desktop client, record its exact version and date and exercise every behavior in the opening paragraph. Releases can include a verified server and preview bundles for clients whose UI checks are incomplete. Mark the scope and limitations in the release notes.

Windows Node 22 and 24 are the blocking package platforms. The Ubuntu and macOS Node 22 and 24 matrix and Linux Tesseract checks passed for `bdeedd7` on 2026-11-30. This records automated server coverage. Clean-machine MCPB and desktop UI results remain pending. [Compatibility CI](https://github.com/noobieisgod/pdf-decompiler-mcp/actions/runs/46421769944)

Image behavior is request driven, not inferred from a nonexistent generic client capability. `auto` returns a resource link and text URI. A client profile may explicitly request inline content after that client has been tested.

Inspector 1.0.0 was also attempted on 2026-08-01. Its package emitted an official v1 deprecation notice and the connection closed before discovery, so it is not listed as compatible.

## Client Configuration (v4.0.1 — 10 Tools)

All seven clients below connect over stdio to the 10-tool MCP server (`SCHEMA_VERSION = "4.0.0"`). You can also generate snippets with `npx -y pdf-decompiler setup --client <name> --allow-root /path/to/pdfs`.

- **Claude Desktop** (`claude_desktop_config.json` or `.mcpb` Desktop Extension):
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
- **Claude Code:**
  ```bash
  claude mcp add pdf-decompiler -- npx -y pdf-decompiler mcp --allow-root /path/to/pdfs
  ```
- **Codex (`codex` CLI / Desktop):**
  ```bash
  codex mcp add pdf-decompiler -- npx -y pdf-decompiler mcp --allow-root /path/to/pdfs
  ```
  *(Or `[mcp_servers.pdf-decompiler]` in `~/.codex/config.toml`.)*
- **Cursor** (`.cursor/mcp.json` or `~/.cursor/mcp.json`): uses `"mcpServers"` with `"command": "npx"` and `"args": ["-y", "pdf-decompiler", "mcp", "--allow-root", "/path/to/pdfs"]`.
- **Windsurf** (`~/.codeium/windsurf/mcp_config.json`): uses `"mcpServers"` with `"command": "npx"` and `"args": ["-y", "pdf-decompiler", "mcp", "--allow-root", "/path/to/pdfs"]`.
- **VS Code** (`.vscode/mcp.json` — uses `"servers"` with `"type": "stdio"`, **not** `"mcpServers"`):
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
- **Antigravity (`agy` CLI / Desktop):**
  ```bash
  agy mcp add pdf-decompiler -- npx -y pdf-decompiler mcp --allow-root /path/to/pdfs
  ```
  *(Writes `"mcpServers"` in `~/.gemini/config/mcp_config.json` / `~/.gemini/antigravity/mcp_config.json`.)*

## Manual Windows checks

From a v4.0.1 source checkout, run `npm ci`. If validating release artifacts (`pdf-decompiler-4.0.1.tgz`, Windows x64 `.mcpb` preview, and `checksums.sha256`), compare SHA-256 hashes before installing and use the synthetic `text.pdf` fixture so only test content reaches the desktop client.

```powershell
$artifacts = (Resolve-Path (Read-Host 'Directory containing the v4.0.1 downloads')).Path
$testRoot = Join-Path $env:TEMP ('pdf-decompiler-rc-' + [guid]::NewGuid().ToString('N'))
$pdfs = (New-Item -ItemType Directory -Path (Join-Path $testRoot pdfs) -Force).FullName
Copy-Item test/fixtures/generated/text.pdf $pdfs
Get-FileHash (Join-Path $artifacts 'pdf-decompiler-4.0.1.tgz'), (Join-Path $artifacts 'pdf-decompiler-4.0.1.mcpb')
```

### Codex

1. Install the tarball in the isolated test directory, run `doctor`, and register the local stdio entry point under a test name.

   ```powershell
   $install = Join-Path $testRoot npm
   npm.cmd install --prefix $install (Join-Path $artifacts 'pdf-decompiler-4.0.1.tgz')
   $entry = Join-Path $install 'node_modules/pdf-decompiler/src/index.mjs'
   node $entry doctor --cache-mode none --allow-root $pdfs
   codex mcp add pdf-decompiler-rc -- node $entry mcp --cache-mode none --allow-root $pdfs
   ```

2. Restart the Codex desktop client, start a fresh Codex task, and verify discovery for `pdf-decompiler-rc` using the MCP settings or `/mcp`. Run the common tool checks below through the desktop client. Remove the test configuration afterward with `codex mcp remove pdf-decompiler-rc`. [Codex MCP configuration](https://learn.chatgpt.com/docs/extend/mcp)

### Claude Desktop

1. Preflight the bundle's own entry point in an isolated directory.

   ```powershell
   $bundle = Join-Path $artifacts 'pdf-decompiler-4.0.1.mcpb'
   $unpacked = Join-Path $testRoot mcpb-preflight
   node node_modules/@anthropic-ai/mcpb/dist/cli/cli.js unpack $bundle $unpacked
   node (Join-Path $unpacked 'src/index.mjs') doctor --cache-mode none --allow-root $pdfs
   ```

2. In **Settings → Desktop app**, manage **Extensions**, open **Advanced settings**, and choose **Install Extension**. In older settings layouts, open **Extensions** directly. Select the candidate MCPB and allow only `$pdfs`. If a prior PDF Decompiler extension is active, disable it during the test. Verify discovery in a fresh chat and run the common tool checks below. Disable the candidate afterward and restore the previous configuration. [Claude Desktop extension instructions](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)

### Common tool checks

1. Confirm `doctor` passes Node, allow-root, and startup checks. Confirm the client discovers all ten tools listed in the [README](../README.md#mcp-tool-surface) (including `pdf_search_folder` and `pdf_verify_claim`).
2. Open `$pdfs\text.pdf` through `pdf_open` with `ocrPolicy: "off"`. Use the returned `documentId` and `extractionFingerprint` in subsequent calls. Save the `sourceId` for `pdf_close`.
3. Call `pdf_search` for `Heading Alpha` and check for a citation to `page:1`. Call `pdf_get_pages` with `pages: [1]`, `mode: "text"`, and `outputFormat: "markdown"`. Verify `Heading Alpha deterministic retrieval` appears in structured content.
4. Call `pdf_verify_claim` with a matching statement against the cited `elementId` (`provider: "auto"`) and verify `verdict: "supported"` with an offline deterministic check.
5. Call `pdf_render_page` for page 1 with `format: "png"`, `maxDimension: 128`, and `imageDelivery: "inline"`. Verify PNG rendering. Repeat with `imageDelivery: "resource"` and verify that the client can follow the returned URI and display the matching image. Record any limitation separately for inline and resource delivery.
6. Call `pdf_render_page` for page 2 of the same document. Verify a structured `page_unavailable` error. Call `pdf_close` with `{ sourceId }` (or document identity). Verify the close confirmation, then quit the desktop client and check that its candidate server process exits cleanly.

Record the client version, date, package checksum, OS/architecture, and each outcome. Mark unsupported or hidden behavior as `partial` with the observed limitation. (Historical v3.3.0 validation records are retained in the table below.)

| Client | Version / date | Artifact SHA-256 | Install / doctor / discovery | Search / pages | Inline / resource | Error / shutdown | Result and limitations |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Isolated Windows npm tarball + stdio (maintainer check) | Node 24.14.1 / 2026-12-01 (Windows x64) | `146bf59bf3679d0296dcadb68349684109b36020a0d0f8e48aa170d9be48d757` (`.tgz` RC2) | Pass (`npm install` 2.21 s, `doctor` 0.29 s, 8 tools discovered) | Pass (`text.pdf`, `sample-annual-report.pdf` p.14 in 0.92 s, Amazon FY2019 p.38 28×8 aligned, NACA CR-only xref 708 pp) | Pass (`png` inline + `resource` URI read) | Pass (`page_unavailable` + `pdf_close` + clean exit) | Partial automated; maintainer environment, not a clean machine |
| Codex CLI (`cmd.exe` fresh-profile install) | `codex-cli 0.144.4` / 2026-12-02 (Windows x64, Node 24.14.1) | `878e0f89eb4914684bf6d58c901b7e619d0d9f3323b9aa8ed4687dbe9972bf90` (v3.3.0 `.tgz`) | Pass (`npm install -g` 7.06 s + `codex mcp add` with folder spaces) | Pass (`Attention Is All You Need.pdf`: 28.4 BLEU p.8, restarted 41.8 BLEU p.8) | Exercised via stdio check above | Pass (`outside.pdf` -> `path_denied`; non-interactive `codex exec` auto-cancels destructive `pdf_close`) | Partial automated; CLI MCP verified across restart; Codex Desktop GUI remains pending |
| Codex Desktop bundled runtime | `OpenAI.Codex 26.1120.6357.0` (`codex-cli 0.171.0-alpha.13.2`) / 2026-12-02 (Windows x64) | `878e0f89eb4914684bf6d58c901b7e619d0d9f3323b9aa8ed4687dbe9972bf90` (v3.3.0 `.tgz`) | Pass (`mcp list` discovered `cmd.exe`-registered server) | Pass (`Attention Is All You Need.pdf`: 15 pages, title on p.1) | Exercised via stdio check above | Pass (`rc=0`, clean exit) | Partial automated; bundled runtime verified; manual Codex Desktop GUI discovery still pending |
| Antigravity CLI (`agy`) | `agy 1.5.21` / 2026-12-02 (Windows x64, Node 24.14.1) | `878e0f89eb4914684bf6d58c901b7e619d0d9f3323b9aa8ed4687dbe9972bf90` (v3.3.0 `.tgz`) | Pass (`agy mcp add` -> `~/.gemini/config/mcp_config.json` with folder spaces) | Pass (`Attention Is All You Need.pdf`: 28.4 BLEU p.8, restarted 41.8 BLEU p.8) | Pass (`read_resource` verified in Run 2) | Pass (`outside.pdf` -> `path_denied`, clean exit) | Partial automated; CLI MCP verified across restart; Antigravity Desktop `2.36.0` shares config file, GUI check pending |
| Claude Code | `2.1.334` / 2026-12-02 (Windows x64, Node 24.14.1) | `878e0f89eb4914684bf6d58c901b7e619d0d9f3323b9aa8ed4687dbe9972bf90` (v3.3.0 `.tgz`) | Pass (`claude mcp add` + `claude mcp list` -> `Connected` with folder spaces) | Pending user sign-in (`claude auth login`) | Pending user sign-in | Pending user sign-in | CLI installed and MCP stdio handshake verified; PDF chat query pending sign-in |
| Claude Desktop | `AnthropicPBC.Claude 6.28899.6.0` / 2026-12-02 (Windows x64) | `74555d7241765207ec9e74df11ebd3bcbf8b2a33518aadf40d50646419a13ebe` (v3.3.0 `.mcpb`) | Unpacked preflight Pass (`doctor` with 2 folders containing spaces); UI install Pending | Unpacked stdio Pass (2 sessions across restart on `Attention Is All You Need.pdf`) | Pending UI check | Unpacked stdio Pass (`path_denied` + `pdf_close`) | Preview. Manual Extensions UI install, folder picker, and clean-machine Windows MCPB checks pending |
