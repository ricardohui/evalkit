import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { workspaceTools } from '../../src/agent-runners/workspace-tools.ts';
import { temporaryDirectory } from '../support/cli.ts';

const aFolder = (files: Record<string, string>) => {
  const folder = temporaryDirectory();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
};

describe('the file tools an agent works with', () => {
  it('reads a file with line numbers, and says so when it is missing', async () => {
    const tools = workspaceTools(aFolder({ 'src/cart.ts': 'export const a = 1;\nexport const b = 2;\n' }));

    expect(await tools.call('Read', { path: 'src/cart.ts' })).toEqual({ isError: false, text: '1\texport const a = 1;\n2\texport const b = 2;\n3\t' });
    expect(await tools.call('Read', { path: 'src/nope.ts' })).toMatchObject({ isError: true, text: expect.stringContaining('src/nope.ts') });
  });

  it('lists files by pattern and searches their text, leaving out node_modules', async () => {
    const tools = workspaceTools(aFolder({
      'src/cart.ts': 'export function total() {}\n',
      'src/money.ts': 'export const zero = 0;\n',
      'node_modules/lib/index.ts': 'export function total() {}\n',
    }));

    expect(await tools.call('Glob', { pattern: 'src/*.ts' })).toEqual({ isError: false, text: 'src/cart.ts\nsrc/money.ts' });
    expect(await tools.call('Grep', { pattern: 'function total' })).toEqual({ isError: false, text: 'src/cart.ts:1:export function total() {}' });
    expect(await tools.call('Grep', { pattern: 'nothing like this' })).toEqual({ isError: false, text: 'no matches' });
  });

  it('refuses a call whose arguments are not what the tool takes', async () => {
    const tools = workspaceTools(aFolder({}));

    expect(await tools.call('Read', { file: 'x' })).toMatchObject({ isError: true });
    expect(await tools.call('Delete', { path: 'x' })).toMatchObject({ isError: true, text: expect.stringContaining('no tool named Delete') });
  });

  it('never reads or writes outside the folder, whether by .., an absolute path or a symbolic link', async () => {
    const outside = aFolder({ 'secret.txt': 'secret' });
    const folder = aFolder({ 'ok.txt': 'fine' });
    symlinkSync(join(outside, 'secret.txt'), join(folder, 'link.txt'));
    symlinkSync(outside, join(folder, 'linked-folder'));
    const tools = workspaceTools(folder);

    for (const path of ['../secret.txt', join(outside, 'secret.txt'), 'link.txt', 'linked-folder/secret.txt']) {
      expect(await tools.call('Read', { path }), path).toMatchObject({ isError: true, text: expect.stringContaining('outside') });
    }
    expect(await tools.call('Write', { path: 'linked-folder/new.txt', content: 'x' })).toMatchObject({ isError: true });
    expect(() => readFileSync(join(outside, 'new.txt'))).toThrow();
  });

  it('writes a file, creating its folders, and replaces it when it exists', async () => {
    const folder = aFolder({});
    const tools = workspaceTools(folder);

    expect(await tools.call('Write', { path: 'tests/cart.spec.ts', content: 'first' })).toEqual({ isError: false, text: 'wrote tests/cart.spec.ts' });
    await tools.call('Write', { path: 'tests/cart.spec.ts', content: 'second' });

    expect(readFileSync(join(folder, 'tests/cart.spec.ts'), 'utf8')).toBe('second');
  });

  it('edits a file by replacing text that occurs exactly once', async () => {
    const folder = aFolder({ 'a.ts': 'const x = 1;\nconst y = 1;\n' });
    const tools = workspaceTools(folder);

    expect(await tools.call('Edit', { path: 'a.ts', old: 'const x = 1;', new: 'const x = 2;' })).toEqual({ isError: false, text: 'edited a.ts' });
    expect(readFileSync(join(folder, 'a.ts'), 'utf8')).toBe('const x = 2;\nconst y = 1;\n');
    expect(await tools.call('Edit', { path: 'a.ts', old: 'nothing', new: 'x' })).toMatchObject({ isError: true, text: expect.stringContaining('not found') });
    expect(await tools.call('Edit', { path: 'a.ts', old: '= ', new: '- ' })).toMatchObject({ isError: true, text: expect.stringContaining('2 times') });
    expect(readFileSync(join(folder, 'a.ts'), 'utf8')).toBe('const x = 2;\nconst y = 1;\n');
  });
});
