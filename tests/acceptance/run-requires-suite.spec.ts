import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';

describe('evalkit run', () => {
  it('takes a suite file, and says so when given a dataset', () => {
    const cwd = temporaryDirectory();
    writeFileSync(join(cwd, 'cases.json'), JSON.stringify([{ input: 'a', metadata: {}, tags: [] }]));

    const { status, stderr, stdout } = harness(['run', 'cases.json', '--subject', './x.mjs'], { cwd });

    expect(status).toBe(2);
    expect(stderr).toContain('evalkit run takes a suite file (*.eval.ts)');
  });
});
