import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClaude } from '../support/fake-claude.ts';
import { judgedProject, judgedSuite } from '../support/judged-suite.ts';

function project() {
  const built = judgedProject(judgedSuite({ caseIds: ['a', 'b'] }));
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const run = (...args: string[]) => built.evalkit(['run', 'j.eval.ts', ...args], { claudeCommand: claude.command });
  return { ...built, claude, run };
}

describe('REQ-220: a suite run remembers what its judges said', () => {
  it('asks the judge nothing the second time the same answers are judged', () => {
    const { run, claude, cwd } = project();

    const first = run();
    const asked = claude.invocations().length;
    const second = run();

    expect(first.status).toBe(0);
    expect(asked).toBe(2);
    expect(second.status).toBe(0);
    expect(claude.invocations()).toHaveLength(asked);
    expect(existsSync(join(cwd, '.eval-cache'))).toBe(true);
  });

  it('asks again with --no-cache', () => {
    const { run, claude } = project();

    run();
    run('--no-cache');

    expect(claude.invocations()).toHaveLength(4);
  });
});
