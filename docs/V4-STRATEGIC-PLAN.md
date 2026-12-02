# PDF Decompiler v4.0 — Strategic Plan, Codebase Audit & Bottleneck Registry

- **Status:** Approved Strategic Plan (**Pending Explicit Execution Authorization** — no source-code changes started)
- **Date:** 2026-12-03
- **Author:** Google Antigravity (Gemini 4 Neon, High)
- **Baseline State:** Local `main` at `4a0211f` (`rev 38`, with unstaged Codex 2026-12-02 entries in [HANDOFF.md](../HANDOFF.md) and [DEVELOPMENT-LOG.md](../DEVELOPMENT-LOG.md)); `origin/main` 3 commits ahead at `a0311c5` (`Release v3.3.1`, `rev 39`: unmapped-font deferred OCR recovery, `search_text_coverage_incomplete` warnings, `table-context.mjs`, Windows CMD setup docs).

## Owner-Approved Strategic Decisions

1. **Permissive Relicensing (`AGPL-3.0-only` → `Apache-2.0`):** Migrate off `mupdf` (`AGPL-3.0-only`) to an Apache-2.0/BSD-3-Clause **PDFium WASM** backend (paired with PDFium/PDF.js vector path extraction), gated on `>= rev 39` parity across our frozen held-out benchmarks, then drop `mupdf` and relicense to **Apache-2.0**.
2. **Public npm Publication (`pdf-decompiler`):** Prepare for public npm distribution (`"private": false` when ready) targeting the shorter package name **`pdf-decompiler`** (confirmed unclaimed on npm, preserving `pdf-decompiler-mcp` compatibility). Actual `npm publish` still waits for explicit final release authorization.
3. **Clean v4.0 Schema Milestone:** Cut a clean v4.0 schema and MCP surface (compact defaults, slim `tools/list`, one-shot `source` path calls, bounded folder/corpus search, MCP `roots/list` auto-authorization, plus first-class CLI and Agent Skill `SKILL.md`).
4. **Optional Pure-Node Local OCR (`onnxruntime-node` PP-OCR):** Add an optional/auto-installable pure-Node `onnxruntime-node` PP-OCR worker (`pdf-decompiler ocr install`), keeping default `npx` install lightweight and Tesseract CLI as fallback.
5. **Verifiable Claim Gate (Opt-In, Harness-Enforceable):** Integrate an opt-in claim-against-source verification layer (`pdf_verify_claim`, HMAC-SHA256 signed attestations, Stage 1 local deterministic structural/numeric/unit/derived-math checks + Stage 2 pluggable semantic decision models: local ONNX NLI `TinyLettuce`/`HHEM`, TypeSafe AI `Jev`, Google `Gemini Decisions API` text+crop, or OpenAI-compatible judge, plus Claude Code/Codex/Cursor Stop Hook, `pdf-decompiler gate`, and `verifyAttestation()` middleware).

---

## 1. Repository State & Full Codebase Architecture Baseline

All 51 modules under `src/` (~12,000 LOC) plus `origin/main`'s `rev 39` diff (`4b32a4b`) were audited end-to-end:

- **Entry & MCP Server:** [`src/index.mjs`](../src/index.mjs), [`src/server/create-server.mjs`](../src/server/create-server.mjs), [`src/server/schemas.mjs`](../src/server/schemas.mjs) — 8 stdio tools, Zod v4 schemas, structured envelopes, `doctor`.
- **Runtime, Security & Cache:** [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs), [`src/runtime/subprocess.mjs`](../src/runtime/subprocess.mjs), [`src/runtime/extract-worker.mjs`](../src/runtime/extract-worker.mjs), [`src/runtime/render-worker.mjs`](../src/runtime/render-worker.mjs), [`src/runtime/budget.mjs`](../src/runtime/budget.mjs), [`src/runtime/cursor.mjs`](../src/runtime/cursor.mjs), [`src/runtime/table-selection.mjs`](../src/runtime/table-selection.mjs), [`src/security/source.mjs`](../src/security/source.mjs), [`src/cache/cache-manager.mjs`](../src/cache/cache-manager.mjs).
- **Dual Backends:** [`src/backend/hybrid-document-backend.mjs`](../src/backend/hybrid-document-backend.mjs) eagerly parses every PDF in both `pdfjs-dist` (Apache-2.0) and `mupdf` WASM (`AGPL-3.0-only`). Every other direct dependency in [`package.json`](../package.json) is MIT or Apache-2.0.
- **Extraction, Layout & Tables:** [`src/extract/document.mjs`](../src/extract/document.mjs) → [`src/extract/page-processor.mjs`](../src/extract/page-processor.mjs) → [`src/extract/router.mjs`](../src/extract/router.mjs) → [`src/extract/text.mjs`](../src/extract/text.mjs) (XY-Cut++), [`src/extract/headers-footers.mjs`](../src/extract/headers-footers.mjs), [`src/extract/links.mjs`](../src/extract/links.mjs), [`src/extract/images.mjs`](../src/extract/images.mjs) (920 LOC monolith), [`src/extract/vector-regions.mjs`](../src/extract/vector-regions.mjs), 5-tier native table cascade ([`src/extract/tables.mjs`](../src/extract/tables.mjs), [`src/extract/vector-table.mjs`](../src/extract/vector-table.mjs), [`src/extract/vector-lattice-tables.mjs`](../src/extract/vector-lattice-tables.mjs) at 1,234 LOC), and Tesseract CLI + opt-in Python RapidOCR ([`src/extract/ocr.mjs`](../src/extract/ocr.mjs), [`src/extract/ocr-rapidocr.mjs`](../src/extract/ocr-rapidocr.mjs), [`src/extract/raster-rules.mjs`](../src/extract/raster-rules.mjs), [`src/extract/ocr-tables.mjs`](../src/extract/ocr-tables.mjs), [`src/extract/ocr-deskew.mjs`](../src/extract/ocr-deskew.mjs), [`src/extract/ocr-spread.mjs`](../src/extract/ocr-spread.mjs)).
- **Canonical Model, Markdown & Search:** [`src/model/canonical.mjs`](../src/model/canonical.mjs), [`src/model/geometry.mjs`](../src/model/geometry.mjs), [`src/markdown/serializer.mjs`](../src/markdown/serializer.mjs), [`src/markdown/export.mjs`](../src/markdown/export.mjs), linear-scan [`src/search/bm25.mjs`](../src/search/bm25.mjs), and optional FP32 Transformers.js [`src/search/semantic.mjs`](../src/search/semantic.mjs).

---

## 2. Market Research, Competitive Landscape & Strategic Positioning

### Competitive Snapshot (2026)

| Project | Est. GitHub Stars | License | Install / Interface | Core Positioning | Key Gap We Can Beat |
| --- | ---: | --- | --- | --- | --- |
| **`opendataloader-pdf`** | ~30,300 | **Apache-2.0** | Java 11+ JDK + wrappers | Batch RAG PDF-to-MD/JSON + benchmark-led README | Requires Java 11+ JDK; batch converter, not a token-bounded agent retrieval/verification engine |
| **`SylphxAI/pdf-reader-mcp` → `anymd`** | ~1,100 | Permissive | `npx -y @sylphx/anymd setup` (CLI + MCP) | Fast Rust multi-format file-to-Markdown | Security CVE (`CVE-2026-62264`), panics, no verifiable bbox/table-cell slicing |
| **`run-llama/liteparse`** | ~527 | **Apache-2.0** | `lit` CLI + **Agent Skill** + MCP | Local PDFium spatial parser | Grid snapping bleeds on merged tables; no built-in BM25/hybrid index or security sandbox |
| **`jztan/pdf-mcp`** | ~178 | **MIT** (migrated off PyMuPDF AGPL in v3.0) | `uvx pdf-mcp` (1-line zero-install) | Selective reading + folder corpus search + hidden-text guards | Requires Python/`uv`/`pywin32`; slow warm search; missing `readOnlyHint`; broken bad-OCR layer handling |
| **`yamadashy/pdfvision`** | Growing | Permissive | `npx pdfvision` (CLI + TS lib + MCP) | Diagnostic search → crop → render for vision LLMs | No persistent BM25/hybrid index, no structured table slicing, no folder search or offline OCR |
| **`pdf-decompiler-mcp` (v3.3)** | Early | **`AGPL-3.0-only`** (`mupdf` only) | Windows `.tgz` URL + manual `--allow-root` | Bounded cited PDF MCP server | Install friction, AGPL wall, MCP-only ceremony/token tax, Windows-first framing, Python OCR venv |

### Five Root Causes of Current Low Star Velocity

1. **Install Friction:** `"private": true` blocks `npx -y`, Smithery, Official MCP Registry, and Terminal Trove. Windows-only `.tgz` URL + manual `--allow-root` drops casual visitors before first run.
2. **`AGPL-3.0-only` License Wall:** Driven solely by `mupdf`. Commercial and agent-builder teams avoid AGPL copyleft dependencies (`opendataloader-pdf` and `jztan/pdf-mcp` v3.0 both moved to Apache-2.0/MIT).
3. **MCP-Only + Stateful 4-Call Ceremony + Token Tax:** Coding agents (Claude Code, Codex CLI, Cursor terminal) increasingly prefer **CLI + Agent Skill (`SKILL.md`)** (zero upfront `tools/list` schema tax) or 1-call path-based MCP tools + folder search. Our exploratory eval ([AGENT-WORKFLOW-EVALUATION.md](AGENT-WORKFLOW-EVALUATION.md)) measured `+46%` to `+58%` higher token usage than `jztan/pdf-mcp`.
4. **Windows-First Framing + External OCR Friction:** Labeling macOS/Linux "best-effort" alienates most GitHub/HN developers; high-accuracy OCR currently requires a 400 MB Python `rapidocr` venv.
5. **Academic Messaging:** Internal architecture terminology hides the 10-second visual "aha!" moment (1/10th the tokens, exact table cell + units, cropped visual proof, and claim verification).

### Winning Strategic Positioning

> **PDF Decompiler — The Verifiable, Token-Bounded PDF Engine for AI Agents (CLI + Agent Skill + MCP)**
> *"Stop burning 50k tokens or hallucinating numbers from 200-page PDFs. Search local PDFs and folders, slice exact table cells with headers & units, verify claims against authoritative PDF sources, and auto-crop pixel-accurate visual proof — 100% local, zero Python, zero Java, Apache-2.0."*

- **Do not** compete head-on with `opendataloader-pdf` / `docling` / `anymd` as a generic whole-file Markdown converter.
- **Own the "Verifiable High-Stakes Agent Retrieval" category** (10-Ks, engineering datasheets, legal/regulatory specs, clinical/academic tables) across **three surfaces from one `npx` package**:
  1. **CLI:** `npx pdf-decompiler search|read|table|crop|inspect|verify|gate|ocr|setup`
  2. **Agent Skill:** `skills/pdf-decompiler/SKILL.md` (`npx skills add`)
  3. **MCP Server:** `npx -y pdf-decompiler mcp` (with `pdf-decompiler-mcp` alias, 1-command `setup`, MCP `roots/list` auto-auth, one-shot path calls, folder search, and `pdf_verify_claim`).

---

## 3. Verifiable Claim Gate Design & Competitive Analysis

### Competitive White Space
- **Enterprise guardrail platforms** (**Patronus AI / Lynx**, **Galileo / Luna**, **Vectara / HHEM**, **Cleanlab**, **AWS Bedrock Automated Reasoning**) are heavyweight cloud SaaS/monitoring stacks operating on generic RAG text chunks—not local PDF engines with exact bounding boxes, structured tables (`title` + `units` + `headers`), and crop proofs.
- **Standalone verification MCPs** (`eleata-verify-mcp`, `jev-mcp`, `refcheck`) only judge text pasted into them; they cannot independently resolve authoritative PDF elements or verify table units/geometry.
- **PDF MCPs** (`jztan/pdf-mcp`, `anymd`, `liteparse`, `pdfvision`) extract/search/crop PDFs, but none offer a built-in claim-verification gate.
- **System One Decision Models (`TypeSafe AI Jev`, `Google Gemini Decisions API` / `gemini-decision-1`):** Run parallel typed judgments (`choice`, `score`, `noul` yes/no probabilities) in **70–250 ms** with **$0 output token cost** (~$0.042/M input tokens on Jev; `gemini-decision-1` also supports multimodal **crop image verification**). Note: decision models eliminate *generative formatting hallucinations*, not 100% of misclassifications—so deterministic structural/numeric checks must always run first.

### Honest Enforcement Architecture (3 Composable Layers)

An MCP server is a tool provider, not an inline proxy between an LLM and the end user, so MCP instructions alone cannot physically stop an LLM from typing unverified text. Making verification **genuinely non-optional when enabled** requires 3 layers:

1. **Layer 1 — `pdf_verify_claim` Tool + Cryptographically Signed Attestations:**
   - Input: `{ claim, citations: [{ documentId, extractionFingerprint, elementId, page, ... }], derivedMath? }`.
   - The server **never trusts agent-pasted quotes**—it resolves the authoritative canonical element + `tableContext` (title, units, headers, `sourceBbox`) directly from the generation.
   - **Stage 1 (Deterministic Structural & Numeric Gate — <5 ms, $0, 100% local):** Verifies citation existence in the generation, verbatim number/sign/percent presence, row/column header alignment, `tableContext.units` (`millions` vs `thousands`), and independent recomputation of derived ratios/sums (catching failures like the CVS `T07` segment-vs-consolidated denominator error).
   - **Stage 2 (Pluggable Semantic Decision Gate — Explicitly Opt-In):**
     - **Air-gapped local ONNX:** MIT-licensed `TinyLettuce` / `LettuceDetect` (ModernBERT/Ettin 17M–68M) or `HHEM` ONNX via `onnxruntime-node` (zero data leaves the machine).
     - **System-One Decision APIs:** **TypeSafe AI `Jev`** (`POST https://api.typesafe.ai/v1/systemone`) and **Google `Gemini Decisions API`** (`gemini-decision-1`, optionally passing the rendered PNG crop for visual verification).
     - **Enterprise BYO Judge:** Any OpenAI-compatible endpoint (Azure OpenAI, internal vLLM, Bedrock proxy).
   - Output: `{ verdict: "SUPPORTED" | "UNSUBSTANTIATED" | "CONTRADICTED" | "INSUFFICIENT_EVIDENCE", structuralChecks, semanticScores, counterEvidence, attestation }` where **`attestation` is an HMAC-SHA256 signed receipt** bound to `(claimHash, documentId, extractionFingerprint, elementIds, bbox, verdict, verifier, timestamp)`.
2. **Layer 2 — Harness-Level Hard Blocking (Makes It Mandatory):**
   - **Coding Agents (Claude Code / Codex / Cursor / Antigravity):** Opt-in **Stop / Pre-Response Hook** + `pdf-decompiler gate <draft.json>` CLI that blocks finalizing unless every cited claim carries a valid `SUPPORTED` attestation, forcing automatic discard/revision of unsubstantiated claims.
   - **Enterprise Pipelines (LangGraph / OpenAI Agents SDK / Claude Agent SDK / backend APIs):** Lightweight `verifyAttestation()` middleware rejecting any downstream response lacking valid signed receipts before it reaches an end user or database.
3. **Layer 3 — Strict Opt-In Privacy Contract:**
   - Default remains **100% offline / zero-network** (`--verify-provider off | deterministic | local-onnx | jev | gemini-decisions | openai-compat`). External API providers require explicit opt-in with clear disclosure in [PRIVACY.md](PRIVACY.md).

---

## 4. Go-To-Market & External Adoption Strategy

- **Why cold-emailing Fortune 500 enterprises from personal Gmail fails:** Industry response rates for cold enterprise dev-tool email are **1%–3%** (often `<1%` from `@gmail.com`), and large enterprises have multi-month procurement cycles plus existing contracts with AWS Bedrock, Patronus, Galileo, Harvey, or Hebbia.
- **Why cold outreach to YouTubers/podcasters stalled pre-traction:** Creators rarely feature tools without zero-friction npm installability, permissive licensing, or visible GitHub momentum.
- **Recommended Hybrid Playbook (Bottom-Up Wedge + Signal-Led Builder Outreach):**
  1. **Bottom-Up Launch Wedge:** Ship Apache-2.0 + `npx -y pdf-decompiler` + CLI + Agent Skill + MCP + `pdf_verify_claim` (Deterministic + Jev / Gemini Decisions / local ONNX). Launch on **Show HN**, **r/ClaudeCode**, **r/LocalLLaMA**, **r/mcp**, and the **TypeSafe AI / Jev** & **MCP** communities with audited real-PDF proofs (10-Ks, EIA, central bank, hardware datasheet).
  2. **Ecosystem Directories & Integrations:** Publish to **npm**, **Official MCP Registry**, **GitHub MCP Registry**, **Smithery**, **Glama**, **awesome-mcp-servers**, **Terminal Trove**, and submit clean integration examples to **TypeSafe AI / Jev**, **Promptfoo**, **Pydantic AI**, and **LangGraph**.
  3. **Targeted Technical Builder Outreach (15%–35% reply rate):** Reach out to **founding engineers & CTOs at Seed–Series A vertical AI startups** (fin-tech, legal-tech, compliance, audit, due-diligence) and **AI consultancies**—leading with a 1-command `npx` failure reproduction showing a caught wrong-unit/wrong-year hallucination + signed attestation + crop proof.

---

## 5. Master Bottleneck & Bug Registry (B1–B14)

### Priority 0 — Critical Performance Bottlenecks & Bugs

| ID | Area | Exact Locations | Verified Issue & Impact |
| --- | --- | --- | --- |
| **B1** | Windows CPU Burn | [`src/runtime/subprocess.mjs`](../src/runtime/subprocess.mjs#L45-L74) | Spawns `powershell.exe` + `Get-CimInstance Win32_Process` **every 250 ms** during every extraction/render worker — burns ~1 full CPU core continuously on Windows. |
| **B2** | Render Latency & Cache Miss | [`src/runtime/render-worker.mjs`](../src/runtime/render-worker.mjs#L12-L25), [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs#L815-L844), [`src/backend/mupdf-runtime.mjs`](../src/backend/mupdf-runtime.mjs#L4-L29) | Cold Node+WASM spawn + up to 250 MB stdin copy per render; `renderPage()` **never reads persistent disk cache (`loadDerivedAsset`)**; renders full page *before* cropping (blurry zoomed crops); 8.4M-pixel JS RGB→RGBA loop; shallow-copy mutates cached `budget.usage`. |
| **B3** | Broken Element Filter | [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs#L658-L665) | `includeElementTypes` only gates `element.type === 'figure'` — requesting `['table']` still returns all `block`, `link`, and `annotation` elements. |
| **B4** | Scan Routing Trap | [`src/extract/router.mjs`](../src/extract/router.mjs#L71-L80), [`src/extract/router.mjs`](../src/extract/router.mjs#L127-L159), [`src/extract/images.mjs`](../src/extract/images.mjs#L894-L905) | Full-page scan with 1–10 native words (page #/watermark) hits `visual` before `scan_like` → downscaled to **512 px JPEG `'photo'`** with no deskew/spread/tables. Also `unionBBoxes` inflates `rasterCoverage` to ~95% from two corner logos. |
| **B5** | Dual Parser & RAM Waste | [`src/backend/hybrid-document-backend.mjs`](../src/backend/hybrid-document-backend.mjs#L6-L9), [`src/backend/pdfjs-backend.mjs`](../src/backend/pdfjs-backend.mjs#L12), [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs#L194), [`src/backend/mupdf-page-data.mjs`](../src/backend/mupdf-page-data.mjs#L76-L77) | Eager dual PDF.js + MuPDF WASM parse + 3× raw byte copies on every PDF; parent pins full 250 MB `pdfBytes` in RAM indefinitely; 50k `font.destroy()` WASM calls/page. |
| **B6** | Semantic Embedder Leak & Speed | [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs#L496), [`src/search/semantic.mjs`](../src/search/semantic.mjs#L1-L92) | Per-document `state.embedder` leaks a separate ONNX session + 90 MB FP32 weights per open PDF; unbatched-by-length padding wastes 5–10× CPU; boxed JS float arrays in pretty-printed JSON; RRF fails to fuse grouped BM25 vs ungrouped semantic IDs. |
| **B7** | Token Bloat & 8× Retries | [`src/server/create-server.mjs`](../src/server/create-server.mjs#L52-L197), [`src/server/schemas.mjs`](../src/server/schemas.mjs#L43-L110) | Full 5-type Zod `outputSchema` on all 8 tools bloats `tools/list`; 19 fields/block (10+ nulls + 260 hex chars of IDs/fingerprints); 3× table duplication (`rows`/`cells`/`text`); `applyFairPageBudget` underestimates tokens → up to **8× full re-execution**; `compactText.slice(0, 2048)` emits invalid JSON. |
| **B8** | Security & Crash Bugs | [`src/security/source.mjs`](../src/security/source.mjs#L48-L79), [`src/runtime/document-manager.mjs`](../src/runtime/document-manager.mjs#L251-L335), [`src/runtime/parser-errors.mjs`](../src/runtime/parser-errors.mjs#L31-L40) | `pdf_open({})` crashes with `TypeError`; 1 missing `allowRoot` crashes ALL opens; hex IPv4-mapped IPv6 (`::ffff:7f00:1`) + zone IDs bypass `ipDenied()`; missing required OCR misclassified as `PDF_MALFORMED_UNKNOWN`; partial re-open without `pages` silently skips missing pages. |

### Priority 1 — High-Impact Extraction, Table, Layout, Cache & Search Bottlenecks

| ID | Area | Exact Locations | Verified Issue |
| --- | --- | --- | --- |
| **B9** | Table Bugs & Monolith | [`src/extract/vector-lattice-tables.mjs`](../src/extract/vector-lattice-tables.mjs#L655-L658), [`src/extract/vector-lattice-tables.mjs`](../src/extract/vector-lattice-tables.mjs#L1019-L1035), [`src/extract/page-processor.mjs`](../src/extract/page-processor.mjs#L337-L348), [`src/extract/tables.mjs`](../src/extract/tables.mjs#L487-L517) | Empty-row pruning wipes **all** `rowSpan` to `1`; booktabs shatters wrapped multi-line cells when `bands <= 3`; StructTree short-circuits entire page; `$` / `(1,234)` split columns & fail regexes (live Microsoft p.56 & EIA p.31 bugs); partial-ruled shards are discarded instead of expanded; `maxInputVectors: 4096` trips on charts before filtering. |
| **B10** | Layout & `headers_footers` Regression | [`src/extract/text.mjs`](../src/extract/text.mjs#L674-L691), [`src/extract/headers-footers.mjs`](../src/extract/headers-footers.mjs#L1-L71), [`src/extract/links.mjs`](../src/extract/links.mjs#L256-L285), [`src/model/canonical.mjs`](../src/model/canonical.mjs#L77-L81) | In-column heading (`width >= 80pt`) slices entire multi-column page horizontally; non-transitive `.sort()` comparators; `page.text` ignores XY-Cut++ order; zero single-page chrome detection explains `-7.1 pp` olmOCR `headers_footers` drop; `canonical.mjs:80` `insertionHint` uses `+ 500` instead of `- 500` (misplacing figures/links); links in tables are unanchored. |
| **B11** | `images.mjs` & `document.mjs` Waste | [`src/extract/images.mjs`](../src/extract/images.mjs#L212-L243), [`src/extract/images.mjs`](../src/extract/images.mjs#L415-L474), [`src/extract/document.mjs`](../src/extract/document.mjs#L88-L133), [`src/extract/page-processor.mjs`](../src/extract/page-processor.mjs#L435-L470) | `renderPageCanvas` PNG-encodes, pixel-scans, base64-encodes, and **discards** every page; `inline-*` images stall **500 ms–16 s** in `resolveObjAsync`; `JSON.stringify(chunkResults)` runs per page; `[IMG_LOCAL_N]` index-shift leaks placeholders; image-OCR passes PDF points instead of pixel dims (`pixelWidth/Height`), distorting bboxes. |
| **B12** | Cache & Pagination Scaling | [`src/cache/cache-manager.mjs`](../src/cache/cache-manager.mjs#L24-L86), [`src/cache/cache-manager.mjs`](../src/cache/cache-manager.mjs#L176-L198), [`src/runtime/table-selection.mjs`](../src/runtime/table-selection.mjs#L76-L104) | Pretty-printed JSON (`null, 2`) bloats cache 2–4×; `cache.evict()` is **never called**; `icacls.exe` spawns on every startup; dead-PID lockfile blocks for 60 s; `selectTable()` is quadratic $O(R^2 \cdot C)$ `JSON.stringify`; `pdf_document_info` is unbounded and hashes full Markdown on disk. |
| **B13** | OCR Quality, Parity & Python Friction | [`src/extract/page-processor.mjs`](../src/extract/page-processor.mjs#L96-L222), [`src/extract/ocr-deskew.mjs`](../src/extract/ocr-deskew.mjs#L10-L48), [`src/extract/ocr-rapidocr.mjs`](../src/extract/ocr-rapidocr.mjs#L191-L250) | Tesseract starts at 72 DPI and skips retry on `confidence === 0`; `visualType === 'mixed'` disables deskew/spread/tables/retries; RapidOCR lacks spread, deskew, and borderless tables and needs a 400 MB Python venv + disk PNG roundtrips; fixed RGB thresholds break yellowed `old_scans`; `ocr-deskew` ignores `0.5°–1.9°` skews. |
| **B14** | BM25 Linear Scan & Ranking | [`src/search/bm25.mjs`](../src/search/bm25.mjs#L76-L291) | No inverted index ($O(D)$ full scan + duplicated text/citations); eager `excerpt()` runs on ALL matches before top-K; nested `outline.items` dropped; no field boosts (`heading`/`outline`/`table_header`); page mode emits single-element score instead of `pageScore`; CJK unigram explosion. |

---

## 6. Six-Phase Implementation Roadmap

Every phase ends with full validation gates (`npm run schemas:generate`, `npm run check`, `npm run docs:check`, `npm test`, targeted benchmark replays) and updates to [HANDOFF.md](../HANDOFF.md), [DEVELOPMENT-LOG.md](../DEVELOPMENT-LOG.md), and [ROADMAP.md](../ROADMAP.md) so the shared Codex session stays continuously synchronized.

### Phase 0 — Repository & Shared-Handoff Sync
- Reconcile local `main` (`4a0211f`) with `origin/main` (`a0311c5` / `v3.3.1`, `rev 39`), preserving Codex's 2026-12-02 entries in [HANDOFF.md](../HANDOFF.md) and [DEVELOPMENT-LOG.md](../DEVELOPMENT-LOG.md).
- Clean `test/fixtures/generated/desktop.ini` (add `desktop.ini` to `.gitignore`) and normalize the 5 CRLF/LF schema drift files; verify baseline green gates.

### Phase 1 — Critical Bugs, Security Hardening & Runtime/Cache/IPC Performance
- **Workers & Rendering:** Eliminate Windows 250 ms `powershell.exe` CIM polling (`subprocess.mjs`); introduce pooled idle-timed isolated `render-worker.mjs` reading from cached PDF path with direct clipped-matrix rendering at target DPI + `alpha = true` RGBA pixmaps (`mupdf-runtime.mjs`); fix `ocr_unavailable` error classification (`parser-errors.mjs`, `extract-worker.mjs`).
- **Cache & Runtime:** Switch `CacheManager` to compact JSON + binary derived render assets; wire `cache.loadDerivedAsset()` into `renderPage()` (deep-cloning `budget`); wire debounced `cache.evict()` into runtime lifecycle; skip redundant `icacls.exe` and disk writes in `none` mode; reap dead-PID lockfiles immediately; stop pinning 250 MB `pdfBytes` in parent RAM; fix $O(R^2 \cdot C)$ `selectTable()`; fix `includeElementTypes`, `pdf_open({})`, partial re-open without `pages`, unbounded `pdf_document_info`, `compactText.slice()`, and 8× budget retry loops.
- **Security & Backend Quick Wins:** Tolerate missing `allowRoots` entries; block hex IPv4-mapped IPv6 (`::ffff:7f00:1`) and zone IDs (`source.mjs`); lazy-open MuPDF only on first raster/vector call; avoid `Uint8Array` copy; unify `readMupdfTableEvidence` + `withMupdfPageVectors` + deduplicate `font.destroy()`; merge MuPDF + PDF.js metadata; fix `explicitDestination` active-page `cleanup()` (`page-data.mjs`); fix `canonical.mjs:80` `insertionHint` (`- 500`); buffer `markdown/export.mjs` writes.

### Phase 2 — Extraction Accuracy, Layout, `headers_footers`, Tables & Modularization
- **Routing & Images:** Fix scan-with-1-word routing trap (`scan_like` before `visual`); replace `unionBBoxes` coverage with real union/grid area; track `setFillGray`/`setFillCMYKColor` white backgrounds; CJK-aware `wordCount`; allow `visualType === 'mixed'` in OCR recovery; upscale initial Tesseract render to `~1400 px` and retry on 0-token failures; fix image-OCR `pixelWidth/Height` bbox bug; eliminate `renderPageCanvas` throwaway PNG encode and `inline-*` 500 ms–16 s timeout stalls; split `images.mjs` into `operator-inspection.mjs`, `canvas-render.mjs`, `image-extraction.mjs`; fix `[IMG_LOCAL_N]` index-shift and per-page `JSON.stringify` accounting in `document.mjs`.
- **Layout & `headers_footers`:** Fix in-column heading horizontal page-slicing (`text.mjs:674-691`); replace non-transitive `.sort()` comparators; build `page.text` in XY-Cut++ order; anchor links inside tables; upgrade `headers-footers.mjs` (line-level signatures, proportional zones, `yBottom`, `±4 pt` clustering, Roman numerals, even/odd parity) + precision-guarded single-page running-chrome tagging (`role: 'header' | 'footer'`) validated on frozen DEV + held-out olmOCR.
- **Tables & OCR Parity:** Split `vector-lattice-tables.mjs` into `table-primitives.mjs`, `vector-lattice.mjs`, `vector-booktabs.mjs`; fix `rowSpan` wipeout on empty-row pruning; remove StructTree page-wide short-circuit; fix booktabs multi-line cell shattering (`bands <= 3`) and multi-tier super-headers (EIA p.31); unify currency/parentheses regexes and merge currency-only columns (Microsoft p.56); expand partial-ruled shards instead of deleting; pre-filter axis-aligned rules before `maxInputVectors`; unify scanned tables on `raster-rules.mjs` + enable borderless financial tables on RapidOCR + share sub-degree (`0.25°`) deskew, adaptive thresholding (`old_scans`), and spread splitting across both engines.

### Phase 3 — Retrieval Speed/Quality, v4.0 Token Ergonomics & Verifiable Claim Gate
- **BM25 & Hybrid Search:** True inverted postings index in `bm25.mjs` (~5–10× smaller index, deferred top-K `excerpt()`, recursive `outline.items`, conservative field boosts, consistent `pageScore`, pooled cross-doc stats); singleton shared embedder on `DocumentManager` + length-sorted batching + packed binary embedding cache + evaluate INT8 (`q8`) ONNX quantization (targeting 5–10× faster cold indexing & ~60–75% lower RSS); fix RRF grouped-vs-ungrouped ID mismatch + cosine cutoff.
- **v4.0 Token Savings & Zero-Ceremony MCP:** Slim `tools/list` output schemas; default compact citations & omit null/default block fields + redundant table `text`; add compact/page modes to `pdf_search_documents`; add **one-shot `source` path calls** on `pdf_search`/`pdf_get_pages`/`pdf_render_page` with automatic session handle reuse + `pdf_close({ sourceId })`; add bounded **folder/corpus search** (`pdf_search_folder`); integrate **MCP `roots/list`** auto-authorization (retaining deny-by-default otherwise) + hidden-text prompt-injection diagnostics.
- **Verifiable Claim Gate (`src/verify/`):**
  - Implement `pdf_verify_claim` MCP tool, `pdf-decompiler verify` / `pdf-decompiler gate` CLI, and `verifyAttestation()` JS helper.
  - Stage 1 deterministic structural/numeric/unit/derived-math checker + HMAC-SHA256 signed attestations.
  - Stage 2 opt-in pluggable semantic verifiers: local ONNX NLI (`TinyLettuce`/`HHEM`), **TypeSafe AI `Jev`**, **Google `Gemini Decisions API`** (text + rendered crop PNG), and OpenAI-compatible judge.
  - Opt-in Claude Code / Codex / Cursor Stop Hook & strict-mode skill rules enforcing discard/revision of unsubstantiated claims.

### Phase 4 — Zero-Python Pure-Node PP-OCR & Apache-2.0 PDFium Migration
- **Zero-Python Local OCR:** Implement isolated Node.js `onnxruntime-node` PP-OCR worker (`src/extract/ocr-onnx-node.mjs`, `src/extract/ppocr-worker.mjs`) consuming raw RGBA pixel buffers over SHA-256-verified Apache-2.0 PP-OCR ONNX models (`pdf-decompiler ocr install`), keeping Tesseract CLI as fallback.
- **Permissive PDFium Backend & Relicensing:** Implement Apache-2.0/BSD-3-Clause **PDFium WASM** backend (`src/backend/pdfium-runtime.mjs`, `src/backend/pdfium-page-data.mjs`) behind a clean `PdfBackend` interface. **Gate:** Only drop `mupdf` and relicense `LICENSE` / `package.json` to **`Apache-2.0`** after proving `>= rev 39` parity on the frozen 90-PDF olmOCR held-out split + all SEC 10-K/EIA/Microsoft controls.

### Phase 5 — CLI + Agent Skill + npm (`pdf-decompiler`) + Launch & Signal-Led Adoption
- **Three Surfaces from One Package (`pdf-decompiler` + `pdf-decompiler-mcp` bin alias):**
  - CLI (`mcp`, `setup`, `search`, `read`, `table`, `crop`, `inspect`, `verify`, `gate`, `ocr install`, `doctor`)
  - Agent Skill (`skills/pdf-decompiler/SKILL.md` via `npx skills add`)
  - MCP Server (`npx -y pdf-decompiler mcp` + 1-command `setup` for Claude Code, Claude Desktop, Cursor, Codex, VS Code)
- **Cross-Platform CI & npm Prep:** Equal macOS (arm64), Linux (x64), and Windows (x64) CI gates; npm publication prep (`"private": false` upon final release authorization).
- **README & Distribution Launch:** 10-second visual before/after hero (tokens burned + exact cell/units + crop proof + signed claim verification), `npx` / Skill / MCP tabs, honest comparison table, registry submissions (Official MCP Registry, GitHub MCP Registry, Smithery, Glama, awesome-mcp-servers, Terminal Trove), Show HN + TypeSafe AI/Jev + Reddit launch, and targeted vertical-AI startup / consultancy outreach.

---

## 7. Verification Gates & Re-Plan Triggers

### Automated Gates (Required Every Phase)
```powershell
npm run schemas:generate
npm run check
npm run docs:check
npm run fixtures:verify
npm run license:check
npm run evaluation:verify
npm test
npm run test:local-pdfs
```
Plus gated live OCR suites when touching OCR/tables:
```powershell
$env:PDF_DECOMPILER_TEST_OCR="1"; npm run test:ocr
$env:PDF_DECOMPILER_TEST_RAPIDOCR="1"; node --test test/ocr-rapidocr.test.mjs
```

### Empirical Benchmark Gates (Frozen Splits — No Tuning on Held-Out)
1. **Performance & RSS (Phase 1 & 3):** `artifacts/perf-audit/compare_revisions.mjs` (Windows CPU/wall time after removing 250 ms PowerShell polling + pooled clipped rendering) and fresh disjoint hybrid retrieval cold-latency/RSS benchmark.
2. **Extraction, Layout & Table Parity (Phase 2 & 4):** Frozen 90-PDF native olmOCR held-out replay (421 checks), `omni-heldout-20`, `heldout-tables-15.json` + `neg-prose-10.json` (`0/10` prose FPs), plus real-world controls (Amazon p.38 & p.47, Microsoft p.56, EIA p.31, Banco Central do Brasil p.16).
3. **Verifiable Claim Gate Suite (Phase 3):** Precision/recall benchmark with positive controls + deliberately wrong-year, wrong-unit (`millions` vs `thousands`), wrong-scope (CVS `T07` / Northwind segment vs consolidated), and miscomputed-ratio negative controls.
4. **End-to-End Agent Token Gate (Phase 3 & 5):** Fresh disjoint agent workflow benchmark measuring real API tokens, accuracy, and bbox overlap vs. `jztan/pdf-mcp` (targeting **-40% to -60% token reduction**).
5. **Clean-Machine Manual Checks (Phase 5):** `npx` CLI + Skill + MCP smoke tests on Windows, macOS, and Linux across Claude Code, Codex CLI, Cursor, and Claude Desktop.

### Re-Plan Triggers
- If PDFium WASM lacks reliable vector-path extraction on the 90-PDF olmOCR held-out split, pair PDFium rasterization with PDF.js operator-list CTM path extraction (still 100% Apache-2.0).
- If `q8` semantic quantization degrades held-out MRR@5 or evidence recall vs FP32, retain FP32 weights while keeping singleton embedder + length-sorted batching + binary `Float32Array` storage.
- If `onnxruntime-node` hits Windows/macOS native prebuild friction under `npx`, fall back to `onnxruntime-web` WASM SIMD or an optional add-on package (`@pdf-decompiler/ocr-onnx`).
