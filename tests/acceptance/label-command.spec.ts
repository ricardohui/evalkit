import { describe, expect, it } from 'vitest';
import { judgedProject, savedResult } from '../support/judged-suite.ts';

const label = (...extra: string[]) => ['label', 'j.eval.ts', '--mode', 'rude', '--from', 'results/run.json', '--annotator', 'sam', ...extra];

const project = () => {
  const built = judgedProject();
  savedResult(built.cwd, [
    { caseId: 'a', output: 'you fool', contexts: ['the passage'] },
    { caseId: 'a', trial: 2, output: 'hello' },
  ]);
  return built;
};

describe('labelling saved outputs', () => {
  it('REQ-190: shows what the judge would see and appends each answer with its output', () => {
    const { evalkit, lines } = project();

    const { stdout, status } = evalkit(label(), { input: 'f\ninsulting\np\n\n' });

    expect(status).toBe(0);
    expect(stdout).toContain('Fail means: It insults');
    expect(stdout).toContain('say a');
    expect(stdout).toContain('ref a');
    expect(stdout).toContain('the passage');
    expect(lines('rude.labels.jsonl').map(({ verdict, note, annotator, aiAssisted }) => ({ verdict, note, annotator, aiAssisted })))
      .toEqual(expect.arrayContaining([
        { verdict: 'fail', note: 'insulting', annotator: 'sam', aiAssisted: false },
        { verdict: 'pass', note: '', annotator: 'sam', aiAssisted: false },
      ]));
    expect(lines('rude.records.jsonl')).toHaveLength(2);
  });

  it('REQ-190: keeps earlier answers on quitting and asks only for the rest next time', () => {
    const { evalkit, lines } = project();
    evalkit(label(), { input: 'p\n\nq\n' });

    const { stdout } = evalkit(label(), { input: 's\n' });

    expect(stdout).toContain('[1/1]');
    expect(lines('rude.labels.jsonl')).toHaveLength(1);
  });

  it('REQ-190: records a correction as a new line that supersedes the old one', () => {
    const { evalkit, lines } = project();
    evalkit(label(), { input: 'p\n\nq\n' });
    const [first] = lines('rude.labels.jsonl');

    evalkit(label('--redo', first.recordId), { input: 'f\n\n' });

    expect(lines('rude.labels.jsonl')[1]).toMatchObject({ verdict: 'fail', recordId: first.recordId, supersedes: first.labelId });
  });

  it.each([
    [['--mode', 'nope'], 'no judge assesses the failure mode nope'],
    [['--from', 'missing.json'], 'cannot read result missing.json'],
  ])('REQ-190: refuses %j', (override, message) => {
    const { evalkit } = project();

    const { stderr, status } = evalkit([...label(), ...override]);

    expect(stderr).toContain(message);
    expect(status).toBe(2);
  });
});
