# AGENTS.md

evalkit is a TypeScript harness and CLI for evaluating LLM agents: suites of cases with
checks per failure mode, simulated users, trace review and judge validation. **`README.md` is
the manual.** Read the section you need rather than guessing commands or file formats.

## Use evalkit

| To | Read |
|---|---|
| Run a suite, gate it and review failures end to end (offline, free) | [Quick start](README.md#quick-start-run-gate-and-review-an-agent-offline) |
| Write a `*.eval.ts` suite: targets, cases, checks, thresholds | [Eval suites](README.md#eval-suites) |
| Evaluate an agent that asks questions back | [A simulated user](README.md#a-simulated-user) |
| Run it in GitHub Actions on Bedrock | [In CI](README.md#in-ci) |
| Understand a result file, a review item or a label | [Trace and review schemas](README.md#trace-and-review-schemas) |
| Review traces in the browser | [Reviewing traces](README.md#reviewing-traces) |
| Build a custom review interface, or load traces from another tool | [Build your own review interface](README.md#build-your-own-review-interface) |
| Validate a judge against human labels | [Validating a judge](README.md#validating-a-judge) |

JSON Schemas for review items and labels are in `schemas/`. Working code for a custom reviewer
and a trace converter is in `examples/custom-reviewer/`; runnable suites are in `examples/`.

## Build a custom review interface

A reviewer is anything that reads `queue.jsonl` (`evalkit.review-item/v1`) and appends
`labels.jsonl` (`evalkit.label/v1`). Start from `examples/custom-reviewer/web-reviewer.ts`
(a review web page) or `convert-trace.ts` (bring another tool's traces into the built-in page), then
verify with:

```sh
evalkit review check queue.jsonl labels.jsonl      # exit 0 means valid
evalkit labels ingest my.eval.ts --queue queue.jsonl labels.jsonl
```

## Rules that apply when you use or extend it

- **Labels are the human's.** Never write a label, a verdict or a failure-mode note on a
  person's behalf, and never set `aiAssisted: true` to get around a blind or gold queue.
  You may build the tool that collects them.
- **Ask before spending.** Real model, `claude` or AWS calls cost money. Say what a run will
  cost, and ask, before running anything that is not offline. Suites in `examples/support-agent`
  run offline; `examples/returns-desk` calls Bedrock.
- **Never commit credentials, queues or labels with private traces.** Queues and result files hold
  full traces. Do not commit `results/`, `reviews/`, or AWS identifiers.
- Do not call a failing check a bug in the agent until you have read the trace it failed on.

## Work on this repository

Conventions, build and test commands are in `CLAUDE.md`. In short: tests first, `pnpm verify`
must pass before a commit, expected failures are `Result` values (no throwing), and behaviour
changes update `docs/PRD.md` and its changelog.
