import { describe, expect, it } from 'vitest';
import { testRules } from '../../src/scorers/workspace.ts';

const rulesFor = (source: string) =>
  testRules().score({ input: 'go', output: '', expected: undefined, files: { 'tests/a.spec.ts': source }, metadata: { test_file: 'tests/a.spec.ts' } });

const HEADER = "import test from 'node:test';\n";

describe('test_rules', () => {
  it.each([
    ['assert.equal on the default import', "import assert from 'node:assert/strict';\ntest('should add', () => { assert.equal(1, 1); });"],
    ['assert called as a function', "import assert from 'node:assert/strict';\ntest('should add', () => { assert(true); });"],
    ['functions imported by name', "import { strictEqual, throws } from 'node:assert/strict';\ntest('should add', () => { strictEqual(1, 1); throws(() => {}); });"],
    ['a renamed import', "import { strictEqual as same } from 'node:assert/strict';\ntest('should add', () => { same(1, 1); });"],
    ['a namespace import', "import * as assert from 'node:assert/strict';\ntest('should add', () => { assert.ok(true); });"],
  ])('accepts a test that asserts with %s', async (_style, body) => {
    expect(await rulesFor(HEADER + body)).toMatchObject({ passed: true });
  });

  it('rejects a test with no assertion, even when assertions are imported', async () => {
    const score = await rulesFor(`${HEADER}import { strictEqual } from 'node:assert/strict';\ntest('should add', () => { const total = 1 + 1; console.log(total); });`);

    expect(score).toMatchObject({ passed: false, reason: 'test "should add" has no assertion' });
  });

  it('does not take any function for an assertion', async () => {
    const score = await rulesFor(`${HEADER}import assert from 'node:assert/strict';\nfunction strictEqual() {}\ntest('should add', () => { strictEqual(1, 1); });`);

    expect(score).toMatchObject({ passed: false, reason: 'test "should add" has no assertion' });
  });
});
