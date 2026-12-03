# Release Procedure

Publication, remote pushes, releases, and tags require separate authorization. Verification scripts never publish.

A release candidate can pass automated packaging checks while full benchmark and desktop gates are pending. Record the full benchmark results and complete the [desktop checklist](CLIENT-COMPATIBILITY.md#manual-windows-checks) before preparing the final release commit. Repeat package generation, inspection, installation checks, and checksum verification on that exact commit. Use its artifacts for publication after authorization.

1. Confirm the release commit contains only intended changes and prior release tags or the archival branch remain available.
2. Run `npm ci`, fixture verification (`npm run fixtures:verify`), schema generation (`npm run schemas:generate`), `npm audit`, `npm test`, Windows OCR when Tesseract is installed, repository and documentation checks (`npm run check`, `npm run docs:check`), permissive license review (`npm run license:check` — verifying zero copyleft/AGPL runtime dependencies), benchmark, SBOM, package inspection, and release verification on Windows Node 22 and 24. This is the blocking platform gate.
3. Run the configured macOS and Linux CI jobs when those environments are available. Record them as passed, failed, partial, or unverified.
4. Confirm [`PROVENANCE.md`](PROVENANCE.md) reflects the Apache-2.0 PDFium WASM (`@hyzyla/pdfium`) + PDF.js (`pdfjs-dist`) stack and optional peer dependencies (`onnxruntime-node`, `@huggingface/transformers`).
5. Record the desktop and CLI client checks (Claude Desktop, Claude Code, Codex, Cursor, Windsurf, VS Code, Antigravity) with versions, dates, and limitations. Only claim desktop compatibility for a client that passed the manual checks. Mark an MCPB bundle as a preview if desktop installation remains unverified.
6. Before publishing `pdf-decompiler` to the npm registry, run `npm run release:verify -- --release-time`. Keep the `pdf-decompiler` package name (`pdf-decompiler-mcp` remains a bin alias).
7. Run `npm run package:verify -- <clean-output-directory>` (`scripts/verify-packages.mjs`). It validates `npm pack`, tests an isolated `npm install --omit=optional` consumer running `npx -y pdf-decompiler`, stages and packs the cross-platform MCPB bundle, generates an SPDX 2.3 SBOM, and writes SHA-256 checksums. Inspect npm and MCPB file lists to ensure `onnxruntime-node`, test fixtures, and evaluation PDFs are excluded.
8. Test each platform-specific MCPB on a clean machine before claiming that package supports the platform. (No MuPDF Corresponding Source archive is needed in v4.0.0+ because MuPDF was removed.)
9. Confirm README commands (`npx -y pdf-decompiler`, `npm install onnxruntime-node` + `pdf-decompiler ocr install`) and package hashes match the tested commit.
10. Obtain authorization to publish, push, or tag.

Never rewrite Git history, delete legacy tags, force-push, or silently change the package name.
