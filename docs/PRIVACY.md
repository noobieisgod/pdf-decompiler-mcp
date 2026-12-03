# Privacy and Cache Lifecycle

PDF Decompiler has no telemetry. Local extraction, BM25 indexing, OCR, and Stage 1 deterministic claim verification run offline with zero outbound network calls.

## Network access and claim verification (`pdf_verify_claim`)

Outbound network access occurs **only** when explicitly triggered by the caller or administrator:

1. **HTTPS PDF sources:** Opening an `https://` URL via `pdf_open` / `source` (subject to DNS-pinned SSRF checks).
2. **Optional semantic embedding download:** Downloading the pinned local embedding model when `PDF_DECOMPILER_SEMANTIC_ENABLED=true` and `PDF_DECOMPILER_SEMANTIC_ALLOW_DOWNLOAD=true` are both set.
3. **Optional PP-OCRv5 model installation:** Running `pdf-decompiler ocr install` to fetch pinned-commit, SHA-256 verified Apache-2.0 ONNX OCR models.
4. **Opt-in Stage 2 remote claim verification:** **`pdf_verify_claim` (`pdf-decompiler verify`) is strictly offline by default.** With `provider: "auto"` (the default), it runs **Stage 1 deterministic verification only** — even if `TYPESAFE_API_KEY` or other provider keys exist in the environment. Outbound HTTPS calls to TypeSafe AI `Jev` or other Stage 2 decision models (`gemini-decisions`, `openai-compat`) occur **only** with explicit opt-in:
   - Passing an explicit remote provider (`provider: "jev"`, `"gemini-decisions"`, or `"openai-compat"`), **or**
   - Explicitly authorizing remote auto-escalation via `PDF_DECOMPILER_VERIFY_ALLOW_REMOTE=1` (or `--allow-remote-verify`) alongside `TYPESAFE_API_KEY`.
   When Stage 2 remote verification is invoked, only the claim text and the bounded cited element text/table context (never the full PDF or local paths) are transmitted to the configured verifier endpoint.

## Data stored

Depending on the document and enabled features, state can contain the original PDF, source hash, extracted text, OCR text and word geometry, metadata, outlines, annotations, links, tables, cells, images, page and crop renders, complete Markdown exports, BM25 terms and positions, semantic embeddings, warnings, diagnostics, cursor keys, access timestamps, and deletion tombstones.

The loader discards full local paths and full source URLs after loading bytes. Each successful open retains only a process-local safe descriptor: random `sourceId`, source kind, basename or host, sanitized label, and whether the caller supplied the label. Two byte-identical opens may share canonical data while retaining separate descriptors. Descriptors are never written to canonical caches, indexes, citations, resource URIs, or extraction fingerprints.

`pdf_document_info` reports cache mode, exact generation location, permission status, retention, maximum size, active leases, stored data categories, and resource lifetime.

## Modes

| Mode | Reusable persistent cache | Active state | Resource lifetime |
|---|---|---|---|
| `persistent` | Yes | Memory plus generation directory | Until that generation is deleted, evicted, corrupted, or administratively unavailable |
| `ephemeral` | No | Memory plus an owner-restricted process directory | While the owning process and document state remain active |
| `none` | No | Memory for the active PDF and indexes. Requested full Markdown exports use an owner-restricted process directory | Only for the active document lifetime in the owning process |

The extraction worker receives the source PDF through a pipe. Its temporary result file and the renderer's scratch files are removed after each operation. No-cache mode keeps active PDF bytes, canonical data, and search indexes in memory. Its state remains usable by `pdf_search`, `pdf_get_pages`, `pdf_get_element`, `pdf_render_page`, decomposition continuation, and `pdf_close`. Closing one document does not delete another document's state.

Process-local state is removed when its document closes, the server shuts down, or an unrecoverable failure invalidates it. On later startup, abandoned temporary directories older than 24 hours are removed only when their owner fingerprint matches, their recorded process is not alive, and their age is validated.

## Permissions and multiple users

POSIX cache roots use mode `0700`; cache files use `0600`. Windows uses `icacls` to remove inherited access and grant the current account full access. Initialization fails when a persistent cache cannot be restricted unless `PDF_DECOMPILER_ALLOW_SHARED_CACHE_ROOT=true` explicitly accepts that risk.

Persistent data is placed under `users/<owner-fingerprint>` even when multiple operating-system users point to one parent directory. Sharing one owner namespace across users is unsupported. Multiple processes for the same owner coordinate through lock files and generation leases.

## Retention, size, and deletion

Persistent defaults are 30 days and 2 GiB. LRU eviction removes expired or least-recently-used generations until both bounds are satisfied. Active leases are never evicted or deleted.

`pdf_close(sourceId)` releases only that handle. Omitting `sourceId` is accepted only when exactly one handle is active. The final close waits for current operations and then releases process-local state. `deleteCache: true` fails atomically while other handles or operations use the persistent generation, and deletes only after the selected final handle and lease can be released. Deletion returns whether removal occurred and whether absence was verified. Tombstones distinguish deleted, evicted, closed, and corrupt state. The implementation does not claim forensic erasure on flash storage, journaling filesystems, snapshots, or backups.

Backups can retain PDFs, text, images, and embeddings beyond configured retention. Exclude the cache directory from backups when that is not acceptable. Use full-disk encryption for devices that may store sensitive documents. Administrative backup and encryption policy is outside this server.

Complete Markdown exports contain extracted document content and generation-bound resource links. They inherit the owning generation's permissions, retention, LRU accounting, deletion, corruption checks, and active-lease protection. The cache publishes an export only after an atomic write and checksum verification. Changing only Markdown serialization creates a new derived entry without re-extracting the PDF.

## Corruption and recovery

Manifests verify canonical data and extracted asset hashes. A corrupt generation is deleted without being served and must be opened again. The server never silently regenerates an old resource URI under a new extraction fingerprint.
