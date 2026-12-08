import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetRegistry } from '../../src/datasets/registry.ts';
import { diffDatasets } from '../../src/datasets/diff.ts';
import { temporaryDirectory } from '../support/cli.ts';

const aCase = (input: string, expected?: string) => ({ input, metadata: {}, tags: [], ...(expected ? { expected } : {}) });

describe('dataset registry', () => {
  const registered = async () => {
    const root = temporaryDirectory();
    const registry = datasetRegistry(root);
    await registry.register({ name: 'support', cases: [aCase('a')] }, 'v1', 'first');
    await registry.register({ name: 'support', cases: [aCase('a'), aCase('b')] }, 'v2', 'added b');
    return { root, registry };
  };

  it('loads the current or a named version and lists history', async () => {
    const { registry } = await registered();

    expect(await registry.load('support')).toMatchObject({ ok: true, value: { name: 'support', version: 'v2' } });
    expect(await registry.load('support', 'v1')).toMatchObject({ value: { cases: [{ input: 'a' }] } });
    expect(await registry.history('support')).toMatchObject({
      value: [{ label: 'v1', changelog: 'first', caseCount: 1 }, { label: 'v2', changelog: 'added b', caseCount: 2 }],
    });
  });

  it.each([
    ['a reused label', 'v1', 'again', 'already exists'],
    ['an empty changelog', 'v3', '  ', 'changelog'],
    ['a label that is a path', '../x', 'c', 'label'],
  ])('refuses %s', async (_, label, changelog, message) => {
    const { registry } = await registered();

    const result = await registry.register({ name: 'support', cases: [aCase('c')] }, label, changelog);

    expect(!result.ok && result.error).toContain(message);
  });

  it('refuses a version whose content no longer matches its checksum', async () => {
    const { root, registry } = await registered();
    const file = join(root, 'support', 'v2.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"b"', '"tampered"'));

    expect(await registry.load('support')).toMatchObject({ ok: false, error: expect.stringContaining('checksum') });
  });
});

describe('dataset diff', () => {
  it('lists added, removed and changed cases', () => {
    const before = { name: 'a', cases: [aCase('kept', 'x'), aCase('gone')] };
    const after = { name: 'b', cases: [aCase('kept', 'y'), aCase('new')] };

    expect(diffDatasets(before, after)).toEqual({ added: ['new'], removed: ['gone'], changedExpected: ['kept'], changedTags: [] });
  });
});
