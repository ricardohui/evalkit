import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness } from '../support/cli.ts';
import { fakeClaude } from '../support/fake-claude.ts';
import { judgedProject, judgedSuite } from '../support/judged-suite.ts';

function project() {
  const built = judgedProject(judgedSuite({ caseIds: ['rude-a', 'b'] }));
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  built.evalkit(['run', 'j.eval.ts'], { claudeCommand: claude.command });
  const resultFile = join('results', readdirSync(join(built.cwd, 'results')).sort().at(-1)!);
  writeFileSync(join(built.cwd, 'cases.json'), JSON.stringify([{ input: 'earlier case', metadata: { id: 'earlier' }, tags: [] }]));
  const cli = (...args: string[]) => harness(args, { cwd: built.cwd });
  cli('dataset', 'register', 'cases.json', '--name', 'support', '--version', 'v1', '--changelog', 'first');
  const addFailure = (...args: string[]) =>
    cli('dataset', 'add-failure', resultFile, '--name', 'support', '--version', 'v2', '--changelog', 'a failure', ...args);
  const newCases = () => JSON.parse(readFileSync(join(built.cwd, 'datasets/support/v2.json'), 'utf8')) as Record<string, any>[];
  return { cli, addFailure, newCases };
}

describe('REQ-226: a failing case of a suite result becomes a case of the next dataset version', () => {
  it('adds the case with its input, the wrong output and the expected answer', () => {
    const { addFailure, newCases } = project();

    const { status } = addFailure('--case', 'rude-a', '--expected', 'be polite');

    expect(status).toBe(0);
    expect(newCases()).toHaveLength(2);
    expect(newCases()[1]).toMatchObject({
      input: 'say rude-a', expected: 'be polite', tags: ['from-failure'],
      metadata: { id: 'rude-a', failed_output: 'echo say rude-a' },
    });
  });

  it('refuses a case the result does not have', () => {
    const { addFailure } = project();

    const { status, stderr } = addFailure('--case', 'nope');

    expect(status).toBe(2);
    expect(stderr).toContain('the result has no case nope');
  });
});
