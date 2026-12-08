import { describe, expect, it } from 'vitest';
import { compareSuiteRuns, type RunToCompare } from '../../src/suite/compare.ts';

type Passing = Record<string, boolean[]>;

const aRun = (byCase: Passing, failureMode = 'rude'): RunToCompare => ({
  suiteId: 'tone',
  trials: Object.entries(byCase).flatMap(([caseId, passes]) =>
    passes.map((passed, index) => ({
      caseId, trial: index + 1, judgements: [{ failureMode, outcome: passed ? ('pass' as const) : ('fail' as const) }],
    }))),
});

const cases = (count: number, passing: number, prefix = 'c'): Passing =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`${prefix}${index}`, [index < passing]]));

describe('comparing two runs of a suite', () => {
  it('says B is better when its pass rate is higher by more than the noise', () => {
    const { modes } = compareSuiteRuns(aRun(cases(20, 5)), aRun(cases(20, 19)));

    expect(modes).toMatchObject([{ id: 'rude', a: 0.25, b: 0.95, verdict: 'better' }]);
    expect(modes[0]!.interval!.low).toBeGreaterThan(0);
  });

  it('says A is better when B dropped', () => {
    const { modes } = compareSuiteRuns(aRun(cases(20, 19)), aRun(cases(20, 5)));

    expect(modes[0]!.verdict).toBe('worse');
  });

  it('does not call a small difference real', () => {
    const { modes } = compareSuiteRuns(aRun(cases(4, 2)), aRun(cases(4, 3)));

    expect(modes[0]).toMatchObject({ difference: 0.25, verdict: 'no clear difference' });
  });

  it('lists the cases whose result changed, with their pass counts', () => {
    const { flips } = compareSuiteRuns(
      aRun({ steady: [true, true], fixed: [false, false], broke: [true, true], wobbly: [true, false] }),
      aRun({ steady: [true, true], fixed: [true, true], broke: [false, false], wobbly: [true, true] }),
    );

    expect(flips).toEqual([
      { caseId: 'broke', failureMode: 'rude', a: { passed: 2, of: 2 }, b: { passed: 0, of: 2 } },
      { caseId: 'fixed', failureMode: 'rude', a: { passed: 0, of: 2 }, b: { passed: 2, of: 2 } },
      { caseId: 'wobbly', failureMode: 'rude', a: { passed: 1, of: 2 }, b: { passed: 2, of: 2 } },
    ]);
  });

  it('compares only the cases both runs have, and says so for a mode only one run has', () => {
    const { modes, flips } = compareSuiteRuns(
      aRun({ ...cases(10, 5), onlyA: [false] }),
      { ...aRun(cases(10, 5), 'other') },
    );

    expect(modes.map(({ id, verdict }) => [id, verdict])).toEqual([['other', 'not in both runs'], ['rude', 'not in both runs']]);
    expect(flips).toEqual([]);
  });
});
