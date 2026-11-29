# AGENTS.md

Shared persistent instructions for all coding agents (including OpenAI Codex and Google Antigravity) collaborating on **PDF Decompiler MCP**.

## Project Objective

Develop PDF Decompiler MCP into a competitive, independently engineered, lightweight, local-first PDF evidence and retrieval engine for AI agents. Improve both general extraction quality and practical MCP retrieval effectiveness while maintaining technical independence (do not turn this project into a thin wrapper around another complete document processor).

## Primary Context Documents

Read these before changing architecture or claims (do not duplicate their contents here):

- Operational state & next actions: [HANDOFF.md](HANDOFF.md)
- Chronological work record: [DEVELOPMENT-LOG.md](DEVELOPMENT-LOG.md)
- Prioritized objectives & decision gates: [ROADMAP.md](ROADMAP.md)
- System architecture & canonical contract: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Official extraction baseline: [docs/EXTRACTION-BASELINE.md](docs/EXTRACTION-BASELINE.md)
- OCR recovery & recognition experiments: [docs/OCR-EXPERIMENTS.md](docs/OCR-EXPERIMENTS.md)
- MCP retrieval evaluation: [docs/MCP-RETRIEVAL-EVALUATION.md](docs/MCP-RETRIEVAL-EVALUATION.md)
- Benchmarking & verification rules: [docs/BENCHMARKING.md](docs/BENCHMARKING.md)
- Tool & schema contracts: [docs/TOOLS.md](docs/TOOLS.md), [docs/PROVENANCE.md](docs/PROVENANCE.md), [docs/PRIVACY.md](docs/PRIVACY.md)
- Machine-local tooling inventory (gitignored, never commit): `artifacts/LOCAL-ENV.md`

## Collaboration Rules

1. Read the latest [HANDOFF.md](HANDOFF.md) and inspect repository state (`git status`, `git log -5 --oneline`) before beginning work.
2. Identify yourself and your model in each [DEVELOPMENT-LOG.md](DEVELOPMENT-LOG.md) entry.
3. Verify the active branch, current commit, working-tree changes, and ongoing experiments before making edits.
4. Respect changes made by the other agent and the user.
5. Never silently discard, overwrite, reset, or revert unfamiliar changes.
6. Update [HANDOFF.md](HANDOFF.md) after every substantive experiment, implementation milestone, or change in development direction.
7. Record failed experiments and rejected approaches in [DEVELOPMENT-LOG.md](DEVELOPMENT-LOG.md) and relevant docs to prevent redundant work.
8. Record exact reproduction commands, relevant files, commit references, and artifact locations.
9. Clearly distinguish verified results, hypotheses, experimental prototypes, and production changes.
10. Keep the repository in a resumable state throughout development, not only at the end of a session.
11. Do not assume you will receive warning before a usage allowance expires.
12. Do not execute concurrent modifications in the same working tree. If parallel development is authorized, use separate branches and worktrees.
13. Do not duplicate experiments unless independently reproducing their results is necessary.
14. Challenge previous conclusions when evidence warrants it, regardless of which agent produced them.
15. Keep private PDFs, credentials, local machine information, restricted datasets, and large experimental artifacts out of public commits.

## Engineering Constraints and Methodology

- **Controlled evidence:** Use paired comparisons, frozen development/validation splits, and held-out validation before promoting experimental changes into production defaults.
- **No shortcuts:** Do not hardcode benchmark-specific behavior, tune against held-out answers, silently exclude failures, modify official evaluator semantics, sacrifice security or numerical fidelity for scores, or raise/disable resource limits merely to pass hard inputs.
- **Compute discipline:** Do not repeatedly run complete multi-hour benchmarks after minor edits; use representative frozen subsets and independent controls first.
- **Local-first & CPU-practical:** Primary target is Windows 11, Node.js (`^22 || ^24`), CPU-only execution. No mandatory paid APIs, cloud processing, or GPU inference.
- **Preserve public contracts:** Maintain MCP tool schemas, canonical generation identity, source provenance, citation integrity, bounded responses, parser subprocess isolation, and deny-by-default security unless an experimentally justified change requires explicit reconsideration.
- **Licensing:** Evaluate source-code licenses, model-weight licenses, attribution, and redistribution obligations separately before adopting dependencies or pretrained weights.
- **Validation gates:** Run `npm run schemas:generate` (whenever `EXTRACTION_REVISION` or schemas change), `npm run check`, `npm run docs:check`, and `npm test` (plus targeted integration/evaluation checks when relevant) before committing. Never publish releases or external announcements without explicit user authorization.
