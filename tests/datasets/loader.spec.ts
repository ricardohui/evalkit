import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDataset, saveDataset } from '../../src/datasets/loader.ts';
import { aCase, aDataset } from '../support/mothers.ts';

const fileContaining = (text: string, name = 'capitals.json') => {
  const path = join(mkdtempSync(join(tmpdir(), 'dataset-')), name);
  writeFileSync(path, text);
  return path;
};

describe('loading a dataset file', () => {
  it('names the dataset after the file and defaults metadata and tags', async () => {
    const loaded = await loadDataset(fileContaining('[{"input":"q"}]'));

    expect(loaded).toEqual({ ok: true, value: { name: 'capitals', cases: [{ input: 'q', metadata: {}, tags: [] }] } });
  });

  it.each([
    ['a missing input', '[{"input":"q"},{"expected":"x"}]', 'case 2'],
    ['a blank input', '[{"input":"  "}]', 'case 1'],
    ['text that is not JSON', 'nope', 'not valid JSON'],
    ['a document that is not an array', '{}', 'array'],
    ['an empty array', '[]', 'empty'],
  ])('rejects %s', async (_, text, detail) => {
    const loaded = await loadDataset(fileContaining(text));

    expect(loaded.ok).toBe(false);
    expect(!loaded.ok && loaded.error).toContain(detail);
  });

  it('reports a file that cannot be read', async () => {
    expect((await loadDataset('/nowhere/x.json')).ok).toBe(false);
  });
});

describe('JSON lines and saving', () => {
  it('loads one case per line, skipping blank lines', async () => {
    const path = fileContaining('{"input":"a"}\n\n{"input":"b"}\n', 'lines.jsonl');

    const loaded = await loadDataset(path);

    expect(loaded.ok && loaded.value.cases.map((evalCase) => evalCase.input)).toEqual(['a', 'b']);
  });

  it('saves without empty fields, creating folders, and loads back the same', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'saved-')), 'nested/out.json');
    const dataset = aDataset(aCase('a'), { input: 'b', expected: 'c', metadata: { k: 1 }, tags: ['t'] });

    await saveDataset(dataset, path);

    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([
      { input: 'a' },
      { input: 'b', expected: 'c', metadata: { k: 1 }, tags: ['t'] },
    ]);
    expect(await loadDataset(path)).toEqual({ ok: true, value: { name: 'out', cases: dataset.cases } });
  });
});
