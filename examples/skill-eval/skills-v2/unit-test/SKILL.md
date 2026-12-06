---
name: unit-test
description: House rules for testing code in this project. Load this before doing anything that adds or changes tests, including when the user does not say "test" but wants code covered, verified, protected against regressions, or made safe to change. Not for only explaining code.
---

# House rules for unit tests

- Put the test for `src/<module>.ts` in `tests/<module>.spec.ts`.
- Use `test` from `node:test` and `assert` from `node:assert/strict`. No other test library.
- Import the module with its file extension, for example `../src/<module>.ts`.
- Start every test name with "should".
- Give every thrown error its own test.
- Do not change the module under test.
