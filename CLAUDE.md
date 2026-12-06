# Eval harness

- Folders are named by concern, without Clean Architecture layers (docs/adr/0003). Do not add domain/usecase/adapter/infra folders.
- No Effect-TS. Expected failures are `Result` values (`src/result.ts`).
- Requirements: docs/PRD.md (update it and its changelog with behaviour changes). Terms: GLOSSARY.md.
- Tests mirror `src/` under `tests/`. `pnpm verify` runs type checking and all tests.
- `src/cli/main.ts` is the composition root.
- Independent of `../evalkit-ts`: do not reuse or consult it.
- Never call real AWS services without asking first.
