# Third-Party Notices

As of v4.0.0, **PDF Decompiler** (`pdf-decompiler`) is licensed under **`Apache-2.0`** with **zero copyleft (AGPL/GPL/LGPL)** runtime dependencies.

| Package | License | Role |
| --- | --- | --- |
| `@hyzyla/pdfium` | MIT (wrapping BSD-3-Clause Chromium PDFium) | Local WASM PDF page & clipped region rasterization |
| `pdfjs-dist` | Apache-2.0 | PDF structure, text/geometry, annotations, links, CMap decoding, and CTM vector path extraction |
| `@napi-rs/canvas` | MIT | Fast native PNG/JPEG encoding and RGBA canvas manipulation |
| `@modelcontextprotocol/server` | MIT | Official Model Context Protocol stdio server SDK |
| `zod` | MIT | Runtime input/output schema validation and JSON Schema generation |
| `onnxruntime-node` *(optional)* | MIT | Zero-Python local CPU ONNX inference for Apache-2.0 PP-OCR models |
| `@huggingface/transformers` *(optional)* | Apache-2.0 | Opt-in local semantic embeddings (`all-MiniLM-L6-v2-ONNX`, Apache-2.0) |

Run `npm run license:check` to verify that every installed dependency carries an explicit permissive license and that no AGPL/GPL/LGPL dependency is present.
