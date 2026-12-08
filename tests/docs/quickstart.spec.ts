import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';

describe('the quickstart', () => {
  it('has a suite that runs and gates as the guide says', () => {
    const guide = readFileSync('docs/guides/quickstart.md', 'utf8');
    const suite = /```ts\n([\s\S]*?)```/.exec(guide)?.[1];
    expect(suite, 'a ts block in the guide').toBeDefined();
    const cwd = temporaryDirectory();
    writeFileSync(join(cwd, 'support.eval.ts'), suite!);

    const { stdout, status } = harness(['run', 'support.eval.ts', '--gate'], { cwd });

    expect(status).toBe(0);
    expect(stdout).toContain('wrong_answer');
    expect(stdout).toContain('known failure modes held');
  });
});
