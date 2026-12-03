# Security Policy and Deployment Model

Report vulnerabilities privately through GitHub Security Advisories for this repository. Do not include private document contents in a public issue.

## Local-file policy

The default is deny. A local PDF or folder (`pdf_search_folder`) must resolve inside a configured allow root unless unrestricted local access is explicitly enabled. The server obtains the canonical real path before policy checks, so symlinks and Windows junctions cannot escape an allowed root. Deny roots are checked first and take precedence.

When an MCP client supports `roots/list`, the server reads `file://` workspace roots only to **confine** access within already-configured allow roots (or intersect with configured policy); client-supplied `roots/list` entries **never** widen `--allow-root` or bypass `--deny-root` / `PDF_DECOMPILER_UNRESTRICTED_LOCAL_ACCESS`.

Windows comparisons normalize drive-letter and path case. UNC paths are disabled unless explicitly enabled. Device paths, global-root paths, reserved components, and alternate data streams are rejected. POSIX device and virtual filesystem roots `/dev`, `/proc`, and `/sys` are rejected. Traversal and alternate separators are evaluated through platform path resolution. Only regular files are accepted for PDF sources.

Unrestricted local access is enabled only with `PDF_DECOMPILER_UNRESTRICTED_LOCAL_ACCESS=true` or `--unrestricted-local-access`. Deny roots, device restrictions, file type, PDF signature, and size limits still apply.

## HTTPS policy and SSRF protections

Remote sources must use HTTPS without URL credentials. DNS is resolved before connecting (`all: true, verbatim: true`). Every returned address is checked by a **fail-closed** `ipDenied` filter: malformed, unrecognized, or blocked IPv4 and IPv6 addresses are rejected. Blocked ranges include loopback, private/ULA (`fc00::/7`), link-local (`fe80::/10`), site-local (`fec0::/10`), carrier-grade NAT (`100.64.0.0/10`), NAT64 (`64:ff9b::/96`, `64:ff9b:1::/48`), IPv4-compatible IPv6 (`::/96`), IPv4-mapped IPv6 (`::ffff:0:0:0/96`, decoded and checked against IPv4 blocklists), discard-only (`100::/64`), Teredo (`2001::/32`), documentation (`2001:db8::/32`), 6to4 (`2002::/16`), multicast (`ff00::/8`), benchmark, reserved, and unspecified addresses.

The HTTPS connection uses the approved resolution through a pinned lookup callback while preserving TLS hostname verification. Every redirect repeats URL and DNS validation (max 5 redirects). Header limits, streamed byte limits, and an overall wall-clock timeout (`timeoutMs`, default `30_000` ms across DNS, redirects, and body streaming) are enforced.

No network request occurs for ordinary full-text operation or default `pdf_verify_claim` (`provider: "auto"`). Outbound verification calls to TypeSafe AI `Jev` or other Stage 2 decision models require explicit opt-in (`provider: "jev"` / `"gemini-decisions"` / `"openai-compat"` or `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1`). Semantic model download requires both `PDF_DECOMPILER_SEMANTIC_ENABLED=true` and `PDF_DECOMPILER_SEMANTIC_ALLOW_DOWNLOAD=true`. ONNX PP-OCR model installation (`pdf-decompiler ocr install`) fetches Apache-2.0 PP-OCRv5 models only from a pinned ModelScope commit (`b8ff564a23de421e7144385bfe120fe2bb869932`), enforces a 50 MiB size cap and 60s timeout, and verifies exact pinned SHA-256 digests before atomic rename.

## Processing limits

| Limit | Enforcement class |
|---|---|
| PDF bytes and signature | Hard, before parsing |
| Page count | Hard, before page processing |
| Wall-clock deadline | Hard runtime deadline followed by child termination |
| Image dimension | Hard in renderer |
| Accepted decompressed page output | Hard runtime limit at page-chunk boundaries |
| Child result bytes | Hard before parent acceptance |
| Linux native address space | Operating-system-enforced with `prlimit` when available |
| Windows and macOS native memory | Monitored best effort followed by termination |

The configured memory threshold is never left unenforced. Diagnostics report the actual enforcement class. Windows and macOS do not receive a hard-memory claim. A native parser can allocate inside one page before the decompressed-output boundary; that allocation is bounded by the platform memory enforcement class.

OCR, parsing, and rendering run outside the MCP server process. Temporary directories are owner restricted and removed in `finally` blocks. Errors returned to tools omit stacks, local paths, child stderr, and native diagnostics. Debug details go only to stderr when explicitly enabled. Stdout remains MCP protocol traffic.

Markdown is generated only from canonical records. PDF-derived values are untrusted and receive context-specific escaping for paragraphs, headings, lists, tables, links, images, annotations, code blocks, HTML attributes, and serializer comments. Source text cannot inject raw HTML, forge canonical markers, or create arbitrary image syntax. External links permit only HTTP, HTTPS, and mailto without credentials. Local paths, UNC paths, protocol-relative URLs, `file:`, `data:`, and `javascript:` are not emitted.

Malformed PDFs return only the enumerated parser codes and categories documented in [`docs/TOOLS.md`](docs/TOOLS.md). The worker installs top-level rejection and exception handlers, atomically writes one bounded result, and never writes protocol data to stdout. The parent distinguishes sanitized parser rejection, timeout, crash or signal, missing output, malformed output, and oversized output. Unknown parser failures map to `PDF_MALFORMED_UNKNOWN`.

Vector inspection is bounded operator analysis, not a proof of exact painted coverage. Conservative bounds are labeled approximate. Shadings, forms, masks, clipping, and uncertain transforms may produce `visual_unknown`. Classification failure cannot remove independently valid text, links, annotations, or raster figures, and normal decomposition does not eagerly render a page to decide whether it is visual.

## Prompt-injection diagnostics (`hidden_text_suspected`)

PDFs can hide adversarial instructions in microscopic (`<2 pt`) or off-page text layers. During extraction, `src/extract/page-processor.mjs` inspects text span font sizes and page bounds, emits a `hidden_text_suspected` page warning whenever microscopic/off-page character volume crosses threshold or prompt-injection patterns are detected in small/hidden text, and advises callers to treat extracted text as untrusted data and verify visually with `pdf_render_page`.

## Cursors and claim attestations

Cursors are versioned base64url payloads authenticated with HMAC-SHA-256. They bind document ID, extraction fingerprint, operation, normalized argument digest, bounded continuation positions, issue time, expiry, and cursor-key ID. Fair-page cursors additionally bind normalized page order, per-page positions, round-robin position, format, table detail, filters, budgets, and serializer versions. They do not contain plaintext queries, paths, metadata, Markdown bytes, or extracted content.

Cursors are signed, not encrypted. Their minimal routing fields are inspectable. Replay within the validity period is allowed and returns the same deterministic continuation. Changing the query, filters, budgets, operation, document, or generation rejects the cursor. Key rotation may retain old keys for a deliberate transition or retire them immediately. Unknown and retired key IDs are rejected.

Claim verification attestations (`pdf_verify_claim` / `src/verify/attestation.mjs`) use **domain-separated** HMAC-SHA-256 keys (cryptographically separated from cursor keys) and bind `claimSha256`, `verdict`, `confidence`, `provider`, `documentId`, `extractionFingerprint`, sorted `elementIds`, and sorted `sourceDigests`. Both `pdf-decompiler gate` and the opt-in Stop Hook (`examples/hooks/verify-claims-hook.mjs`) **fail closed**: missing signing keys (`PDF_DECOMPILER_ATTESTATION_KEY`), invalid signatures, non-`supported` verdicts, `claimSha256` mismatches against the presented claim, or unattested PDF citations (under `PDF_DECOMPILER_REQUIRE_ATTESTATION=1`) block the response (`exit 2`).

## Cache security

See [Privacy and Cache Lifecycle](docs/PRIVACY.md). Owner-only permissions are required by default. Atomic writes, hashes, locks, leases, LRU, tombstones, and exact-generation resource resolution prevent partial and cross-generation reads.

Each successful open has a process-local source handle. Closing the final handle prevents new generation operations, waits for existing operation leases, and only then releases state. Cache deletion checks handles and leases before mutation and cannot partially delete an active generation.

## Supported versions

Security fixes target supported 4.x releases (`4.0.1+`). Legacy 3.x tags remain historical and are not rewritten. Node.js 22 and 24 (`^22.0.0 || ^24.0.0`) are supported. Node.js 18 and 20 are not supported.
