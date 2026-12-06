# Folders are named by concern, not by Clean Architecture layer

Status: accepted

Source folders are named by concern (`datasets`, `scorers`, `runners`, `ci`, `annotation`, `production`, `workflow`, `reporters`), plus `model-runners`, `subjects` and `cli`, with no domain/usecase/adapter/infra layers. This is a deliberate exception to the author's usual layering: for a library this size the layers produced many single-file folders, and concern-named folders are easier to follow. Interfaces still separate the harness from the outside world, `src/cli/main.ts` is the only place that wires implementations together, and `tests/architecture.spec.ts` fails if scoring or running code reaches for files, processes or providers.
