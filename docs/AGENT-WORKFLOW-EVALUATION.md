# Exploratory End-to-End Agent Workflow Evaluation

> **Methodology status:** Exploratory development benchmark. The runs below were collected during Milestones 2–3 to identify real agent-workflow defects before the focused release. Because of known harness and rubric limitations documented in [Methodology Caveats](#methodology-and-rubric-caveats), treat the comparative numbers below as **exploratory observations**, not a definitive head-to-head ranking.

## Setup and Controls

- **Answering model and harness:** `codex-cli 0.144.4` running `gpt-5.6-luna` (`model_reasoning_effort = "medium"`), `--ephemeral`, `--json`, identical JSON output schema (`task_id`, `answer`, `key_numbers`, `citations`, `status`, `notes`).
- **Workspace and config isolation:** Each run used a fresh temporary `CODEX_HOME` (with copied account auth and an arm-specific `config.toml`) and a fresh temporary working directory containing only the task's PDF(s).
- **Sequential execution and measurement:** Every `(arm, task)` ran sequentially with a 240 s timeout, 50 ms combined process-tree RSS sampling (`psutil`), and exact logged API token usage from `codex exec --json` `turn.completed.usage`.
- **Arms observed:**
  - `decompiler-default` (`0c816be`, `3.3.0` RC baseline),
  - `decompiler-v2` (Milestone 3 prototype before the Amazon p.38 table fix and `pdf_get_element`/`pdf_render_page` contract corrections),
  - `jztan-pdf-mcp` (`pdf-mcp 3.8.0`, PDFium + SQLite FTS5, supports excerpt geometry and crop verification),
  - `shuji-pdf-reader-mcp` (`@shuji-bonji/pdf-reader-mcp 0.23.0`, stateless `pdfjs-dist`),
  - `conventional-shell` (no PDF MCP server; Python `fitz` / `pypdf` via shell).

## Methodology and Rubric Caveats

An independent post-milestone audit identified the following constraints that limit comparative claims from these runs:

1. **No containment comparison:** Because `jztan-pdf-mcp` tools do not declare MCP `readOnlyHint: true` and Codex's strict non-interactive approval gate rejected them, `--dangerously-bypass-approvals-and-sandbox` was passed uniformly to **all** arms. Zero shell calls in the MCP arms reflects observed model behavior under prompt instructions, not enforced OS containment.
2. **T06 and T07 do not isolate cache effects:** `T06` (Q2 FY22 dividend) and `T07` (FY22 capital intensity) are different questions on `CVSHEALTH_2022_10K.pdf` with different tool-call counts, so their wall-time and RSS differences cannot isolate persistent-cache speedup.
3. **T07 denominator error on `decompiler-v2`:** Independent audit of `T07` against the SEC filing (`cvs-20221231.htm`) confirmed that `decompiler-v2` labeled `\$91,409M` segment revenue as CVS consolidated revenue (actual consolidated revenue was `\$322,467M`), invalidating its reported `2.98%` ratio (actual CapEx/revenue ratio is `0.85%`). Accordingly, `decompiler-v2` is **10/12** human-verified on `T01`–`T12` (not 12/12 or 16/16).
4. **Scorer limitations:** The prototype auto-scorer matches pooled numbers without binding each number to its label/unit, credits any overlapping token on native quote/box checks, and credits any sufficiently large in-bounds box on pure scans; it cannot by itself establish exact operand grounding.
5. **Reused development suite and `T03` smoke case:** `T01`–`T12` (including `T03`, which was run as a smoke case) informed the Milestone 3 fixes, so `decompiler-v2` on `T01`–`T12` is a tuned replay rather than a blind holdout. On the 4 fresh cases (`H01`–`H04`), `decompiler-default` was not run.

## Exploratory Results — Primary Suite (`T01`–`T12`, 13 PDFs)

| Arm | Strict Auto Pass | Audited Notes | Logged Total Tokens | Tool Calls (Errors) | Wall Time | Max Peak RSS |
|---|---:|---|---:|---:|---:|---:|
| `decompiler-default` (`0c816be`) | 8/12 | Failed `T07` (strict ROA), `T08` (`40V` abs max vs `36V` rec max), `T11` (`PDF_INVALID_XREF` on CR-only `naca-1949.pdf`), `T12` (OCR misread without inline image) | 5,516,328 | 142 MCP (12 err) | 868.4s | 1,192.5 MiB |
| `decompiler-v2` (tuned replay) | 11/12 | Fixed `T08`, `T11`, `T12`; **failed `T07`** (used `\$91,409M` segment revenue instead of `\$322,467M` consolidated revenue) | 4,262,749 | 113 MCP (7 err) | 816.6s | 1,172.2 MiB |
| `jztan-pdf-mcp` (`3.8.0`) | 11/12 | Answered `T07` with exact `\$2,727M / \$322,467M = 0.85%` (strict auto expected ROA `1.82%`) | 2,695,801 | 81 MCP (0 err) | 720.1s | 982.7 MiB |
| `shuji-pdf-reader-mcp` (`0.23.0`) | 10/12 | Missed `T06` Q2 dividend; answered `T07` with `0.85%` | 2,769,173 | 108 MCP (1 err) | 619.8s | 1,247.5 MiB |
| `conventional-shell` | 11/12 | Answered `T07` with CapEx/OCF `16.86%`; lowest logged tokens and wall time | 1,081,721 | 44 shell | 528.2s | 939.0 MiB |

## Exploratory Results — Fresh Unseen Cases (`H01`–`H04`, 5 PDFs)

| Arm | Strict Auto Pass | Audited Notes | Logged Total Tokens | Tool Calls (Errors) | Wall Time | Max Peak RSS |
|---|---:|---|---:|---:|---:|---:|
| `decompiler-v2` | 3/4 | `H01`, `H03` (pure scan), `H04` passed; `H02` reported exact `79.82%` instead of ratio `0.80` (`+46%` logged tokens vs. `jztan`) | 1,232,358 | 39 MCP (0 err) | 273.3s | 1,304.3 MiB |
| `jztan-pdf-mcp` (`3.8.0`) | 3/4 | `H01`, `H03`, `H04` passed; `H02` reported exact `79.82%` instead of `0.80` | 843,788 | 27 MCP (0 err) | 225.9s | 955.4 MiB |
| `conventional-shell` | 4/4 | Passed all 4 | 509,312 | 20 shell | 201.9s | 568.6 MiB |

## Concrete Defects Surfaced and Fixed for Release

The exploratory runs and subsequent independent audit directly uncovered five high-impact release blockers that were fixed and regression-tested:

1. **Multi-year financial table horizontal split (`AMAZON_2019_10K` p.38, plus `AMAZON_2017_10K`, `COSTCO_2021_10K`, `KRAFTHEINZ_2019_10K`, `CVSHEALTH_2022_10K`):** Fixed segmented zebra-shaded rule bridging, detached column-header recovery, and partial-cut guards in `src/extract/vector-lattice-tables.mjs` (`EXTRACTION_REVISION = 36`).
2. **ISO 32000-1 CR-only (`\r`) `xref` rejection (`naca-1949.pdf`):** Fixed `validatePdfBytes` in `src/security/source.mjs`.
3. **Inline multimodal image budget accounting and explicit format preservation:** Fixed `pdf_render_page` in `src/server/create-server.mjs` and `src/runtime/document-manager.mjs` so explicit `png`/`jpeg` requests are never silently converted, `auto` allows bounded JPEG fallback with accurate `mimeType`, and inline admission and reported `budget.usage.estimatedTokens` use one consistent estimator (`non-image text bytes/4 + pixels/750`) while strictly enforcing full wire `responseBytes`.
4. **`pdf_get_element` backward compatibility + opt-in compact mode:** Preserved full per-cell detail by default while offering explicit `tableDetail: "compact"` and strict bounds/cursor validation.
5. **Measured token overhead remains an open engineering tradeoff:** `decompiler-v2` still uses ~46%–58% more logged tokens than `jztan-pdf-mcp` and ~3.9× more than `conventional-shell` on these exploratory tasks. Closing that gap is deferred to a future post-release milestone once trace breakdowns justify it.
