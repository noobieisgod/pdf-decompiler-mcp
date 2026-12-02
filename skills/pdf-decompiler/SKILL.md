---
name: pdf-decompiler
description: Local-first, Apache-2.0 PDF evidence extraction, cited search, table context, visual crop proof, and cryptographically signed claim verification (CLI + MCP).
---

# PDF Decompiler Skill

Use **PDF Decompiler** whenever reading, searching, quoting, or verifying quantitative/factual claims from local or HTTPS PDFs. Never dump entire PDFs into context when targeted cited retrieval or verification is available.

## Fast Workflow (MCP or CLI)

1. **Locate evidence in 1 call (zero ceremony):**
   - MCP: `pdf_search({ source: "/path/to/report.pdf", query: "Net income", granularity: "page" })` (one-shot `source` automatically opens & reuses a session handle; defaults to compact citations).
   - Folder corpus: `pdf_search_folder({ folder: "/path/to/filings", query: "consolidated revenue" })`.
   - CLI: `npx -y pdf-decompiler search report.pdf "Net income" --page --json`.
2. **Read target pages cheaply:**
   - MCP: `pdf_get_pages({ source: "/path/to/report.pdf", pages: [47], mode: "text", outputFormat: "markdown", citationDetail: "compact" })` (or structured `detail: "compact"`).
   - CLI: `npx -y pdf-decompiler read report.pdf --pages 47 --markdown --compact`.
3. **Inspect tables with exact units & headers:**
   - MCP: `pdf_get_element({ source: "/path/to/report.pdf", elementId: "table:47:1" })` — always check `tableContext.units` (e.g. `(in millions)` vs `(in thousands)`), `tableContext.headers`, and accounting negatives `(15.0)`.
   - CLI: `npx -y pdf-decompiler table report.pdf table:47:1`.
4. **Escalate to visual crop proof when needed:**
   - When `warnings` include `unmapped_font_encoding`, `ocr_uncertain_numbers`, `hidden_text_suspected`, or complex financial tables, render a tight crop:
   - MCP: `pdf_render_page({ source: "/path/to/report.pdf", page: 47, bbox: { x, y, width, height }, imageDelivery: "inline" })`.
   - CLI: `npx -y pdf-decompiler crop report.pdf 47 --bbox x,y,w,h --out proof.png`.
5. **Mandatory Verifiable Claim Gate (Enterprise / Strict Mode):**
   - Before presenting any high-stakes numerical, financial, legal, or compliance claim, call `pdf_verify_claim({ source, claim, elementIds, provider: "auto" })` (runs Stage 1 local deterministic numeric/unit/year/sign/derived-math checks + Stage 2 TypeSafe AI `Jev` if `TYPESAFE_API_KEY` is configured).
   - **Hard rule:** If `verdict !== "supported"`, **discard or revise the claim** — never present an `unsubstantiated` or `contradicted` claim to the user.
   - Attach the returned signed HMAC-SHA256 `attestation` when running under a Stop Hook (`examples/hooks/verify-claims-hook.mjs` or `pdf-decompiler gate`).
