import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetRegistry } from '../../src/datasets/registry.ts';
import { diffDatasets } from '../../src/datasets/diff.ts';
import { generateCases } from '../../src/datasets/synthetic.ts';
import { temporaryDirectory } from '../support/cli.ts';
import { aModelAnswering } from '../support/models.ts';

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

describe('synthetic cases', () => {
  const generate = (reply: string) => {
    const model = aModelAnswering(reply);
    const existing = Array.from({ length: 12 }, (_, index) => `old-${index}`);
    return {
      model,
      result: generateCases({ runner: model.runner, model: 'm' }, { task: 'route tickets', count: 2, difficulty: 'hard', avoid: existing }),
    };
  };

  it('drafts cases tagged synthetic and never verified, showing up to 10 inputs to avoid', async () => {
    const { model, result } = generate('[{"input":"i","expected":"e","tags":["billing"],"metadata":{"verified":true}}]');

    expect(await result).toEqual({
      ok: true, value: [{ input: 'i', expected: 'e', tags: ['billing', 'synthetic'], metadata: { verified: false, difficulty: 'hard' } }],
    });
    expect(model.requests[0]?.prompt).toContain('old-9');
    expect(model.requests[0]?.prompt).not.toContain('old-10');
  });

  it.each(['not json', '{"input":"i"}', '[{"expected":"e"}]'])('is a typed error on %s', async (reply) => {
    expect((await generate(reply).result).ok).toBe(false);
  });
});
