import { describe, expect, it } from 'vitest';
import { filesUnchanged } from '../../src/scorers/workspace.ts';

const scoring = (unchanged: unknown, files: Record<string, string>) =>
  filesUnchanged().score({
    input: 'go',
    output: '',
    expected: undefined,
    files,
    metadata: { files: { 'src/a.ts': 'a' }, ...(unchanged === undefined ? {} : { unchanged }) },
  });

describe('files_unchanged', () => {
  it('passes when only other files were written', async () => {
    expect(await scoring(['src'], { 'tests/a.spec.ts': 't', 'srcs.md': 'x' })).toMatchObject({ passed: true });
  });

  it.each([['src'], ['src/'], ['src/a.ts']])('fails when a file under %s was edited', async (guarded) => {
    expect(await scoring([guarded], { 'src/a.ts': 'edited' })).toMatchObject({ passed: false, reason: 'src/a.ts was changed' });
  });

  it('fails when a file was added to a guarded folder', async () => {
    expect(await scoring(['src'], { 'src/new.ts': 'x' })).toMatchObject({ passed: false });
  });

  it('is not applicable to a case that guards nothing', async () => {
    expect(await scoring(undefined, { 'src/a.ts': 'edited' })).toMatchObject({ kind: 'not-applicable' });
  });
});
