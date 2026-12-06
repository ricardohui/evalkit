---
name: unit-test
description: Write unit tests for a TypeScript module in this project. Use whenever the user asks for tests, test coverage, or to make sure code is covered.
---

# House rules for unit tests

- Put the test for `src/<module>.ts` in `tests/<module>.spec.ts`.
- Use `test` from `node:test` and `assert` from `node:assert/strict`. No other test library.
- Import the module with its file extension, for example `../src/<module>.ts`.
- Start every test name with "should".
- Give every thrown error its own test.
- Do not change the module under test.
