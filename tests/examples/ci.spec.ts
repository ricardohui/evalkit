import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { temporaryDirectory } from '../support/cli.ts';

describe('REQ-089: CI examples', () => {
  const project = () => {
    const cwd = temporaryDirectory();
    mkdirSync(join(cwd, 'evals'));
    mkdirSync(join(cwd, 'bin'));
    writeFileSync(join(cwd, 'evals', 'dataset.json'), JSON.stringify([{ input: 'a', expected: 'a' }]));
    writeFileSync(join(cwd, 'evals', 'subject.ts'), 'export default (input: string) => input;');
    writeFileSync(join(cwd, 'bin', 'evalkit'), `#!/bin/sh\nexec ${process.execPath} ${resolve('src/cli/main.ts')} "$@"\n`);
    chmodSync(join(cwd, 'bin', 'evalkit'), 0o755);
    return { cwd, env: { ...process.env, PATH: `${join(cwd, 'bin')}:${process.env['PATH']}` } };
  };

  it('has a pre-commit hook that runs the real CLI', () => {
    const { cwd, env } = project();
    copyFileSync('examples/ci/pre-commit', join(cwd, 'hook'));
    chmodSync(join(cwd, 'hook'), 0o755);

    const result = spawnSync(join(cwd, 'hook'), { cwd, env, encoding: 'utf8' });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('only uses commands and flags the CLI accepts in the workflow', () => {
    const { cwd, env } = project();
    const commands = [...readFileSync('examples/ci/github-actions.yml', 'utf8').matchAll(/run: (evalkit .*)/g)].map((match) => match[1]!);
    spawnSync('sh', ['-c', 'evalkit run evals/dataset.json --subject ./evals/subject.ts --scorer exact_match --golden golden/baseline.json --save-golden'], { cwd, env });

    expect(commands).toHaveLength(4);
    for (const command of commands.map((each) => each.replace(' --scorer judge', ''))) {
      expect(spawnSync('sh', ['-c', command], { cwd, env }).status, command).toBe(0);
    }
  });
});
