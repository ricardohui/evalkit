import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClaude } from '../support/fake-claude.ts';
import { caseIds, judgedProject, judgedSuite, labelled } from '../support/judged-suite.ts';

const CASES = 200;
const suite = (options = {}) => judgedSuite({ caseIds: caseIds(CASES), thresholds: '{ rude: { minPassRate: 0.9 } }', ...options });

function validated({ mistaken = 0 } = {}) {
  const built = judgedProject(suite());
  labelled(built.cwd, CASES, { mistaken });
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const evalkit = (...args: string[]) => built.evalkit(args, { claudeCommand: claude.command });
  evalkit('validate-judge', 'j.eval.ts', '--mode', 'rude', '--freeze');
  const json = (path: string) => JSON.parse(readFileSync(join(built.cwd, path), 'utf8'));
  const result = () => json(join('results', readdirSync(join(built.cwd, 'results')).sort().at(-1)!));
  const run = () => evalkit('run', 'j.eval.ts', '--gate');
  return { ...built, claude, run, result, json };
}

describe('running a suite with a validated judge', () => {
  it('REQ-192/195/196: lets it gate, leaves out its train cases and reports the corrected rate', () => {
    const { run, result, json, claude } = validated();
    const train = Object.values(json('judges/judged/rude.splits.json')).filter((each) => each === 'train').length;
    const before = claude.invocations().length;

    const { stdout, status } = run();

    expect(status).toBe(0);
    expect(stdout).toContain('rude (judge, corrected)');
    expect(stdout).toContain('known failure modes held');
    expect(claude.invocations().length - before).toBe(CASES - train);
    expect(claude.invocations().at(-1)!.prompt).toContain('judged-Pass');
    expect(result().modes[0]).toMatchObject({ scored: CASES - train, rate: 1, observedRate: 1 });
  });

  it.each([
    ['the definitions change', { fail: 'It swears' }, 'was validated with another prompt'],
    ['the model changes', { model: 'judge-model-2' }, 'was validated with another model'],
    ['its own bar is higher than it measured', { assessor: 'minTpr: 1.01' }, 'failed validation: true pass rate'],
  ])('REQ-195: refuses to gate once %s', (_, change, reason) => {
    const { run, cwd, claude } = validated();
    writeFileSync(join(cwd, 'j.eval.ts'), suite(change));
    const before = claude.invocations().length;

    const { stderr, status } = run();

    expect(status).toBe(2);
    expect(stderr).toContain(reason);
    expect(claude.invocations()).toHaveLength(before);
  });

  it('REQ-195: refuses to gate on a validation older than 28 days', () => {
    const { run, cwd, json } = validated();
    const path = 'judges/judged/rude.validation.json';
    writeFileSync(join(cwd, path), JSON.stringify({ ...json(path), validatedAt: '2020-01-01T00:00:00.000Z' }));

    expect(run().stderr).toContain('was validated more than 28 days ago');
  });

  it.each(['sonnet', 'claude-opus-latest'])('REQ-197: refuses the judge model alias %s', (model) => {
    const { evalkit } = judgedProject(judgedSuite({ model }));

    expect(evalkit(['run', 'j.eval.ts']).stderr).toContain(`judge tone needs a full model id, not the alias ${model}`);
  });
});
