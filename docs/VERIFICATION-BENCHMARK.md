# Verifiable Claim Gate Benchmark

This document records empirical verification results for the two-stage **Verifiable Claim Gate** (`pdf_verify_claim`, `src/verify/`) combining:
- **Stage 1 (Local Deterministic):** Authoritative element existence, numeric grounding, table unit/scale resolution (`(in thousands/millions/billions)`), accounting-negative sign fidelity, temporal/year matching, and derived arithmetic verification (`sum`, `difference`, `ratio`, `share %`, `% change`) in ~0–1 ms with zero API cost.
- **Stage 2 (Opt-In Semantic Decision Model):** Live-verified **TypeSafe AI `Jev`** (`POST https://api.typesafe.ai/v1/systemone`, `model: "jev-latest"` -> `jev-1.14.0`), evaluating 4 parallel calibrated `noul` probability questions (`claim_supported`, `source_contradicts`, `unit_and_period_accurate`, `scope_accurate`) in a single forward pass.

## Controlled 12-Case Precision / Recall Suite

Reproduction command (requires `TYPESAFE_API_KEY`):

```powershell
$env:PDF_DECOMPILER_TEST_JEV="1"; node --test test/verify-jev-live.test.mjs
```

| Case ID | Category | Expected | Stage Resolved | Verdict | Confidence | Latency | Pass |
| --- | --- | --- | --- | --- | ---: | ---: | :---: |
| `P1-exact-revenue` | Positive (exact figure + year) | `supported` | `semantic` (`jev-1.14.0`) | `supported` | 0.98 | 209 ms | PASS |
| `P2-table-millions-unit` | Positive (table `(in millions)` scale) | `supported` | `semantic` (`jev-1.14.0`) | `supported` | 0.96 | 159 ms | PASS |
| `P3-accounting-loss` | Positive (accounting `(15.0)` loss) | `supported` | `semantic` (`jev-1.14.0`) | `supported` | 0.87 | 153 ms | PASS |
| `P4-derived-growth` | Positive (derived 25% growth) | `supported` | `semantic` (`jev-1.14.0`) | `supported` | 0.83 | 162 ms | PASS |
| `N1-wrong-year` | Negative (FY2023 vs FY2025) | `not_supported` | `deterministic` | `contradicted` | 0.92 | 0 ms | PASS |
| `N2-wrong-unit-billions` | Negative (`billion` vs `million`) | `not_supported` | `deterministic` | `contradicted` | 0.92 | 0 ms | PASS |
| `N3-wrong-scope-segment-vs-consolidated` | Negative (segment cited as consolidated) | `not_supported` | `semantic` (`jev-1.14.0`) | `contradicted` | 0.97 | 157 ms | PASS |
| `N4-sign-flip-loss-as-profit` | Negative (`+$15M` vs `(15.0)` loss) | `not_supported` | `deterministic` | `contradicted` | 0.92 | 0 ms | PASS |
| `N5-miscomputed-ratio` | Negative (`50%` vs `25%` growth) | `not_supported` | `semantic` (`jev-1.14.0`) | `unsubstantiated` | 0.51 | 156 ms | PASS |
| `N6-swapped-entity` | Negative (Enterprise vs Cloud Services) | `not_supported` | `semantic` (`jev-1.14.0`) | `contradicted` | 0.99 | 156 ms | PASS |
| `N7-unsupported-extrapolation` | Negative (invented 2026 forecast) | `not_supported` | `deterministic` | `contradicted` | 0.92 | 1 ms | PASS |
| `N8-wrong-unit-thousands` | Negative (`thousand` vs `million`) | `not_supported` | `deterministic` | `contradicted` | 0.92 | 0 ms | PASS |

### Summary Metrics

- **Accuracy:** `12 / 12` (`100%` precision, `100%` recall, `0` false accepts on 8 adversarial traps)
- **Stage 1 Zero-Cost Short-Circuits:** `5 / 8` negative controls rejected locally in `0–1 ms` (`0` API tokens)
- **Stage 2 Jev Latency:** `153–209 ms` per call (`1.15 s` total wall time for all 12 controls)
- **Total Jev API Token Usage:** `4,160` tokens across all 7 Stage 2 calls (~594 tokens/call)
- **Cryptographic Attestation:** Every verdict is signed with HMAC-SHA256 (`src/verify/attestation.mjs`) binding `claimSha256`, `verdict`, `documentId`, `extractionFingerprint`, `elementIds`, and `sourceDigests`, verifiable offline via `verifyAttestation()` and enforced in agent harnesses via `examples/hooks/verify-claims-hook.mjs`.
