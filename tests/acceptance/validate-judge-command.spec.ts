import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClaude } from '../support/fake-claude.ts';
import { caseIds, judgedProject, judgedSuite, labelled } from '../support/judged-suite.ts';

const CASES = 200;

function project({ count = CASES, mistaken = 0 } = {}) {
  const built = judgedProject(judgedSuite({ caseIds: caseIds(CASES) }));
  labelled(built.cwd, count, { mistaken });
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const validate = (...args: string[]) =>
    built.evalkit(['validate-judge', 'j.eval.ts', '--mode', 'rude', ...args], { claudeCommand: claude.command });
  const file = (name: string) => join(built.cwd, 'judges/judged', name);
  const json = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
  return { ...built, claude, validate, file, json };
}

describe('validating a judge', () => {
  it('REQ-191: judges nothing and says what is missing when there are too few labels', () => {
    const { validate, claude, file } = project({ count: 40 });

    const { stderr, status } = validate('--dev');

    expect(status).toBe(2);
    expect(stderr).toMatch(/dev needs \d+ more Pass labels/);
    expect(claude.invocations()).toHaveLength(0);
    expect(existsSync(file('rude.splits.json'))).toBe(false);
  });

  it('REQ-192/193: on dev reports the rates, disagreements and stability, showing examples from train', () => {
    const { validate, claude, json } = project({ mistaken: 100 });

    const { stdout, status } = validate('--dev');

    const splits = Object.values(json('rude.splits.json'));
    const dev = splits.filter((each) => each === 'dev').length;
    expect(status).toBe(0);
    expect(claude.invocations()).toHaveLength(dev * 3);
    expect(stdout).toContain('true pass rate 0.0%');
    expect(stdout).toContain('true fail rate 100.0%');
    expect(stdout).toContain('stability 100.0% over 3 runs');
    expect(stdout).toMatch(/human pass, judge fail: r\/c\d+\/1 - says rude/);
    expect(claude.invocations()[0]!.prompt.match(/<example\d-judged-(Pass|Fail)-/g)).toHaveLength(4);
  });

  it('REQ-194: freezes a record from the test split, and a second run needs --retest', () => {
    const { validate, claude, json } = project();

    const first = validate('--freeze');
    const testRecords = Object.values(json('rude.splits.json')).filter((each) => each === 'test').length;

    expect(first.stdout).toContain('may gate');
    expect(first.stdout).not.toContain('human pass');
    expect(claude.invocations()).toHaveLength(testRecords);
    expect(json('rude.validation.json')).toMatchObject({
      failureMode: 'rude', judgeModel: 'judge-model-1', provider: 'claude', tpr: 1, tnr: 1, retests: 0,
      promptHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(validate('--freeze').stderr).toContain('--retest');
    expect(claude.invocations()).toHaveLength(testRecords);
    validate('--freeze', '--retest');
    expect(json('rude.validation.json').retests).toBe(1);
  });

  it('REQ-195: records a judge below the bar and says it may not gate', () => {
    const { validate, json } = project({ mistaken: 50 });

    const { stdout } = validate('--freeze');

    expect(stdout).toContain('may not gate: true pass rate is below 80.0%');
    expect(json('rude.validation.json').tpr).toBeLessThan(0.8);
  });

  it('REQ-193: records nothing when the judge cannot be reached or the spending limit stops it', () => {
    const { evalkit, validate, file, cwd } = project();

    const unreachable = evalkit(['validate-judge', 'j.eval.ts', '--mode', 'rude', '--freeze']);
    writeFileSync(join(cwd, 'evalkit.config.json'), JSON.stringify({ budgetUsd: 0.01, maxRetries: 0 }));
    const overBudget = validate('--freeze');

    expect(unreachable.stderr).toContain('nothing was recorded');
    expect(overBudget.stderr).toContain('nothing was recorded');
    expect(existsSync(file('rude.validation.json'))).toBe(false);
  });

  it('REQ-193: needs either --dev or --freeze', () => {
    const { validate } = project();

    expect(validate().status).toBe(2);
    expect(validate('--dev', '--repeats', '9').stderr).toContain('--repeats must be 3, 4 or 5');
  });
});
