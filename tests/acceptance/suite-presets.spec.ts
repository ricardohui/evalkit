import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClaude } from '../support/fake-claude.ts';
import { judgedProject } from '../support/judged-suite.ts';

const SUITE = (caseIds: string[]) => `
import { caseOf, codeAssessor, defineSuite, failureMode, judgeAssessor, targets } from 'evalkit';
const rude = failureMode({ id: 'rude', title: 'The answer is rude', fail: 'It insults', pass: 'It is polite' });
const echoed = failureMode({ id: 'echoed', title: 'The answer echoes the question' });
export default defineSuite({
  id: 'judged',
  target: targets.subject({ respond: async (input) => ({ ok: true, value: { output: 'echo ' + input } }) }),
  failureModes: [rude, echoed],
  cases: ${JSON.stringify(caseIds)}.map((id) => caseOf({ id, input: { userMessage: 'say ' + id } })),
  assessors: [
    judgeAssessor({ name: 'tone', failureMode: 'rude', model: 'judge-1' }),
    codeAssessor({ name: 'echo', failureMode: 'echoed', score: ({ record }) => ({ passed: !record.output.text.includes('bad'), reason: 'echo' }) }),
  ],
  thresholds: { echoed: { minPassRate: 1 } },
});
`;

function project(caseIds = ['a', 'b']) {
  const built = judgedProject(SUITE(caseIds));
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const run = (...args: string[]) => built.evalkit(['run', 'j.eval.ts', ...args], { claudeCommand: claude.command });
  const baselineOf = (rude: number) => {
    mkdirSync(join(built.cwd, 'base'), { recursive: true });
    writeFileSync(join(built.cwd, 'base/b.json'), JSON.stringify({ suiteId: 'judged', modes: [{ id: 'rude', rate: rude }] }));
    return 'base/b.json';
  };
  return { ...built, claude, run, baselineOf };
}

describe('REQ-227: presets for suite runs', () => {
  it('pre-merge runs only the code assessors, says what it skipped, and still gates', () => {
    const { run, claude } = project();

    const { stdout, status } = run('--preset', 'pre-merge');

    expect(status).toBe(0);
    expect(claude.invocations()).toHaveLength(0);
    expect(stdout).toContain('skipped in pre-merge: rude');
    expect(stdout).toContain('known failure modes held');
    expect(stdout).toMatch(/echoed/);
  });

  it('nightly runs everything, and gates', () => {
    const { run, claude } = project(['a', 'bad']);

    const { stdout, status } = run('--preset', 'nightly');

    expect(claude.invocations()).toHaveLength(2);
    expect(status).toBe(1);
    expect(stdout).toContain('GATE FAILED: echoed');
  });

  it('release needs a baseline and at least 3 trials, and runs nothing otherwise', () => {
    const { run, claude, baselineOf } = project();

    const noBaseline = run('--preset', 'release', '--trials', '3');
    const fewTrials = run('--preset', 'release', '--baseline', baselineOf(1));

    expect(noBaseline.status).toBe(2);
    expect(noBaseline.stderr).toContain('release needs --baseline');
    expect(fewTrials.status).toBe(2);
    expect(fewTrials.stderr).toContain('release needs at least 3 trials');
    expect(claude.invocations()).toHaveLength(0);
  });

  it('release fails when a failure mode dropped more than 2 points from the baseline', () => {
    const { run, baselineOf } = project(['a', 'b', 'c', 'rude-d']);

    const { stdout, status } = run('--preset', 'release', '--trials', '3', '--baseline', baselineOf(0.8));

    expect(status).toBe(1);
    expect(stdout).toMatch(/GATE FAILED: rude: .*more than 2 points/);
  });

  it('release passes when nothing dropped', () => {
    const { run, baselineOf } = project(['a', 'b']);

    const { stdout, status } = run('--preset', 'release', '--trials', '3', '--baseline', baselineOf(1));

    expect(stdout).toContain('known failure modes held');
    expect(status).toBe(0);
  });

  it('refuses a preset it does not know', () => {
    const { run } = project();

    expect(run('--preset', 'friday').stderr).toContain('--preset must be one of pre-merge, nightly, release');
  });
});
