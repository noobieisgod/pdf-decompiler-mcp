# Licensing and Provenance Review

## Automated findings

- The project metadata, manifest, and codebase use **`Apache-2.0`** (`schemaVersion: "4.0.0"`, `EXTRACTION_REVISION = 41`).
- Primary PDF parsing and rendering run on an **Apache-2.0 / permissive hybrid stack**: Chromium **PDFium WASM** (`@hyzyla/pdfium`, MIT / BSD-3-Clause) and **PDF.js** (`pdfjs-dist`, Apache-2.0). MuPDF (`AGPL-3.0`) was removed in v4.0.0 so the runtime has zero copyleft dependencies.
- MCP SDK, Zod, and `@napi-rs/canvas` packages declare permissive licenses (`MIT` / `Apache-2.0` / `ISC`). Optional peer dependencies `@huggingface/transformers` (Apache-2.0) and `onnxruntime-node` (MIT) are excluded from minimal default installs unless explicitly added by the user.
- Optional pure-Node ONNX PP-OCR uses Apache-2.0 PP-OCRv5 mobile models (`ch_PP-OCRv5_det_mobile.onnx`, `ch_PP-OCRv5_rec_mobile.onnx`) fetched from a pinned ModelScope `RapidAI/RapidOCR` commit (`b8ff564a23de421e7144385bfe120fe2bb869932`) and verified against exact pinned SHA-256 digests (`src/extract/ocr-models.mjs`).
- Generated fixture source is original programmatic text, geometry, vector content, raster patterns, malformed structures, and deterministic security dictionaries under CC0-1.0.
- The readable OCR raster is rendered with the pinned `LiberationSans-Regular.ttf` distributed in `pdfjs-dist` under its included Liberation font license. The generator records hashes and expected behavior, and package allowlists exclude all test PDFs.
- `npm run license:check` reads every installed package license and rejects copyleft runtime dependencies. `npm run package:verify` generates an SPDX 2.3 SBOM from the isolated production stage.

## Backend and verification provenance

- **Element extraction provenance:** Links and annotations preserve `provenance.backend: "pdfjs"` and normalized source subtype/IDs. Page raster rendering tracks `pageRasterBackend: "pdfium"`. Text blocks track `extractionMethod` / `textSource` (`"native"` or `"ocr"`) and `ocrSource` bindings to source pages or canonical figure IDs.
- **Signed Claim Verification Attestations (`pdf_verify_claim`, `pdf-decompiler/verify`):** Every claim verification verdict (`supported`, `unsubstantiated`, `contradicted`) can include an HMAC-SHA256 signed `attestation` (`version: 1`, `algorithm: "HMAC-SHA256"`) binding `claimSha256`, `verdict`, `confidence`, `provider`, `documentId`, `extractionFingerprint`, sorted `elementIds`, and sorted `sourceDigests`. Attestations are signed with domain-separated HMAC-SHA256 keys (distinct from cursor-signing keys) and verified offline via `verifyAttestation()` exported by `pdf-decompiler/verify` (`src/verify/attestation.mjs`).

## Material reviewed

The migration inventory identifies original repository archives, PDFs, and source trees. The 3.0.0 implementation reuses the repository owner's extraction source and adapts official package APIs. No third-party document text is copied into generated synthetic fixtures.

The separate real-world evaluation corpus contains two checked-in PDFs with document-specific licenses and attribution. Medium Test One combines CC BY-SA Wikipedia text, Wikimedia images under the licenses or public-domain claims listed in `evaluation/ATTRIBUTION.md`, project-owned VEXLearn material, and public-domain Declaration of Independence text. Medium Test Two is original VEXLearn material licensed by Eric Lee under CC BY 4.0, excluding third-party marks and depicted interfaces. TSMC's annual report remains download-only because TSMC's terms do not grant republication permission. Evaluation content is excluded from npm and MCPB package allowlists.

Package inspection excludes evaluation PDFs, tests, release archives, and development-only tooling.

## Extraction source research

The native table work reviewed how jztan/pdf-mcp combines ruled and text-aligned tables and scopes reassignment to header geometry. PyMuPDF checks candidate headers against a stable body. Decompiler independently uses repeated numeric right edges to find the body and assign the header. [jztan/pdf-mcp 3.8.0 table source](https://github.com/jztan/pdf-mcp/blob/9f49d972165357cce072ac984b8ce52c72a2f72e/src/pdf_mcp/backend/tables.py), [PyMuPDF 2.2 header source](https://github.com/pymupdf/PyMuPDF/blob/ac3ad01a923b647d7f963d288126259ca8a8fdbc/src/_table_headers.py)

Marker retries detected tables at higher resolution. MinerU Basic crops and orients table regions before recognizing and assigning their words. LiteParse passes physical DPI into Tesseract. Decompiler uses those techniques to guide its own bounded raster retries and validation of recognized table geometry. The changes use existing dependencies and include no upstream source or model weights. [Marker 2.2.1 table processor](https://github.com/datalab-to/marker/blob/32c374bfa01fb74e7ded42fa09f80f1a3e7f8a29/marker/processors/table.py), [MinerU 4.2.3 wheel, `backend/analysis/pdf/tables.py`](https://pypi.org/project/mineru/4.2.3/#files), [LiteParse 2.21.3 Tesseract backend](https://github.com/run-llama/liteparse/blob/95f4633a7e0693b3f4859db16ed4110ed8eb4310/crates/liteparse/src/ocr/tesseract.rs)

LiteParse compares intra-span gaps with ordinary word spacing before using them as table boundaries. Decompiler independently checks whether styled prose fragments form two physical lanes separated by one persistent gutter. This keeps each lane's original text spans and coordinates in the reading-order pipeline. [LiteParse 2.21.3 table source](https://github.com/run-llama/liteparse/blob/95f4633a7e0693b3f4859db16ed4110ed8eb4310/crates/liteparse/src/markdown_layout/tables.rs)

## Historical v3.x ownership and MuPDF archive note

On 2026-11-28, the repository owner confirmed ownership or relicensing authority for all pre-3.0 project source. The competitor evaluation used observed behavior and benchmarks, with project changes implemented independently.

Prior v3.1.0–v3.3.1 releases bundled MuPDF 1.27.0 under `AGPL-3.0-only` and distributed its Corresponding Source archive alongside the release binaries ([v3.3.0 archive](https://github.com/noobieisgod/pdf-decompiler-mcp/releases/download/v3.3.0/mupdf-1.27.0-corresponding-source.tar.gz), SHA-256 `5d9db0febb5c33da2a12c964ec1f90182343b59eea6a8ced9272d7cdacc61ce2`). **MuPDF was completely removed in v4.0.0** in favor of Chromium PDFium WASM (`@hyzyla/pdfium`) + PDF.js (`pdfjs-dist`) so all v4.x releases ship cleanly under `Apache-2.0` with zero copyleft dependencies. Review native canvas notices on each target platform, PDF.js, PDFium, Tesseract, and optional peer dependency (`onnxruntime-node`, `@huggingface/transformers`) notices against the generated SBOM on each release.
