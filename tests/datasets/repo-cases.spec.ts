import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDataset } from '../../src/datasets/loader.ts';
import { datasetFile, temporaryDirectory } from '../support/cli.ts';

function folderWith(files: Record<string, string>, metadata: object) {
  const folder = temporaryDirectory();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return { folder, dataset: datasetFile([{ input: 'go', metadata }], folder) };
}

describe('a case that starts from a repo', () => {
  it('loads the repo files, letting the case replace some', async () => {
    const { folder, dataset } = folderWith(
      { 'shop/src/a.ts': 'a', 'shop/README.md': 'readme', 'shop/node_modules/x/i.js': 'x', 'shop/.git/HEAD': 'h' },
      { repo: 'shop', files: { 'README.md': 'replaced' }, test_file: 't' },
    );
    symlinkSync('/etc/hosts', join(folder, 'shop/hosts'));

    const loaded = await loadDataset(dataset);

    expect(loaded.ok && loaded.value.cases[0]!.metadata).toEqual({
      files: { 'src/a.ts': 'a', 'README.md': 'replaced' },
      test_file: 't',
    });
  });

  it.each([['missing'], ['../elsewhere'], ['/etc']])('refuses the repo %s', async (repo) => {
    const { dataset } = folderWith({}, { repo });

    const loaded = await loadDataset(dataset);

    expect(!loaded.ok && loaded.error).toContain(repo);
  });
});
