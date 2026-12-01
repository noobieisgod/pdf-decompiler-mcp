# Release Communication and Promotion Drafts

> **Status:** Review-only drafts for owner approval. **Nothing in this document has been published, tagged, or posted.**

## Public Positioning (Focused on Demo and Verifiable Features)

Lead with what a stranger can verify locally in under a minute rather than broad benchmark claims:

- **One concrete, checkable workflow:** Ask a question on a long local PDF where adjacent years, rows, or units are easy to confuse (`evaluation/samples/sample-annual-report.pdf` or your own local PDF). PDF Decompiler MCP returns bounded cited search hits, aligned multi-year tables, and a targeted crop wide enough to confirm the title, units, column headers, and row in one glance.
- **Verifiable local-first architecture:** Pure Node.js stdio MCP server (no Python required for default operation), deny-by-default `--allow-root` path containment, DNS-pinned HTTPS loading, isolated worker memory/timeout supervision, immutable generation-bound citations (`documentId`, `extractionFingerprint`, `pageId`, `elementId`, `bbox`), and optional local OCR (Tesseract default, opt-in offline RapidOCR).
- **Clear local-processing boundary:** PDF parsing, OCR, indexing, and caching run locally with no server telemetry. However, your MCP client may send returned text, tables, or cropped images to its configured language-model provider unless you run a local model.
- **Honest exploratory comparison note:** Our exploratory agent-workflow runs ([docs/AGENT-WORKFLOW-EVALUATION.md](AGENT-WORKFLOW-EVALUATION.md)) show that if an agent already has unrestricted shell + Python access, ad-hoc shell scripts use fewer model tokens, and `jztan/pdf-mcp` (PDFium + FTS5) currently uses fewer logged tokens on one-shot queries. Choose PDF Decompiler MCP when you want a read-only Node.js MCP server with explicit allow-root containment, immutable generation-bound citations, aligned table extraction, and bounded visual crops.

---

## Draft 1 — Concise README Intro

> **PDF Decompiler MCP** is a local-first, read-only Node.js MCP server that turns long local PDFs into bounded, coordinate-cited evidence your AI agent—and you—can verify directly.
>
> Instead of dumping an entire document into context or granting shell execution, it searches locally, preserves multi-year table alignment, and renders targeted crops wide enough to confirm row labels, column headers, and units at a glance. All parsing, OCR, indexing, and caching stay on your machine (review your MCP client's model-provider controls before opening sensitive documents).

---

## Draft 2 — Short Launch Post (Show HN / Reddit / GitHub Discussions)

**Title:** *Show HN: PDF Decompiler MCP – Local-first Node.js MCP server for verifiable PDF citations and table crops*

**Body:**
> When an AI agent pulls a number from a 100-page PDF, the hard part isn't getting *an* answer—it's checking whether it grabbed the right year, the right row, and the right units (millions vs. thousands, segment vs. consolidated).
>
> I built **PDF Decompiler MCP**, a local-first Node.js MCP server (no Python required for default operation) designed around bounded, verifiable evidence:
>
> - **Deny-by-default local access:** Only reads folders explicitly passed via `--allow-root`, with isolated worker memory/timeout limits and no server telemetry.
> - **Compact cited search & aligned tables:** `pdf_search` returns page + bounding-box citations; `pdf_get_element` returns structured multi-year tables (with optional `tableDetail: "compact"` for lower context use).
> - **Targeted proof crops:** `pdf_render_page` renders a bounded PNG/JPEG crop showing the table title, units, column headers, and row so you can verify the exact number in one glance.
> - **Local OCR when needed:** Uses Tesseract by default, with an opt-in offline RapidOCR CPU provider for dense scans.
>
> You can try the offline demo on a bundled 24-page sample report in one command (`node examples/demo-verified-citations.mjs`)—or point it at your own local PDF.
>
> **Honest boundaries:** Parsing and caching stay local, but your MCP client still sends returned snippets/crops to whichever LLM provider you configure. If your workflow already permits arbitrary Python shell scripts, shell scripts use fewer tokens.
>
> If you have a public PDF where your agent misreads a table, column, or unit, I'd genuinely love to test it—open an issue with the PDF link, page number, question, and expected evidence.

---

## Draft 3 — GitHub Issue Prompt (Usable Feedback Template)

**Title:** `[Feedback] Share a public PDF where table columns, units, or citations are hard to verify`

**Body:**
> Have a public PDF (annual report, datasheet, specification, academic paper, or scanned document) where an AI agent misreads a table, mixes up adjacent years/units, or gives an unverifiable citation?
>
> Reply with:
> 1. **Public PDF URL** (must be publicly accessible/redistributable, no confidential files)
> 2. **Physical page number** (1-based)
> 3. **Normal user question** you want answered
> 4. **Expected answer & supporting evidence** (exact value, units, and row/column header)
>
> We use real failure cases to build bounded regression fixtures and improve extraction and crop verification.
