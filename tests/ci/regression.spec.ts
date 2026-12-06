import { describe, expect, it } from 'vitest';
import { compareWithBaseline } from '../../src/ci/regression.ts';
import { gate } from '../../src/ci/gate.ts';
import { aReport, aResult } from '../support/reports.ts';

const twenty = (failures: number) =>
  aReport(Array.from({ length: 20 }, (_, index) => aResult(`q${index}`, index < failures ? 'failed' : 'passed')));

const compare = (current = aReport([]), baseline = aReport([]), tolerance = 0.05) => {
  const comparison = compareWithBaseline(current, baseline, tolerance);
  if (!comparison.ok) throw new Error(comparison.error);
  return comparison.value;
};

describe('regression detection', () => {
  it('is clean when nothing changed', () => {
    expect(compare(twenty(1), twenty(1))).toMatchObject({ regressed: false, newFailures: [], newPasses: [] });
  });

  it('flags any newly failing case even within tolerance', () => {
    expect(compare(twenty(1), twenty(0))).toMatchObject({ regressed: true, newFailures: ['q0'] });
    expect(compare(twenty(0), twenty(1))).toMatchObject({ regressed: false, newPasses: ['q0'] });
  });

  it('flags a metric that drops by more than the tolerance', () => {
    const scoring = (value: number) => aReport([aResult('q', 'passed', { exact_match: value })]);

    expect(compare(scoring(0.94), scoring(1))).toMatchObject({ regressed: true });
    expect(compare(scoring(0.95), scoring(1))).toMatchObject({ regressed: false });
  });

  it('flags a scorer that disappeared', () => {
    const baseline = aReport([aResult('q', 'passed', { exact_match: 1, contains: 1 })]);

    expect(compare(aReport([aResult('q', 'passed')]), baseline)).toMatchObject({
      regressed: true, missingScorers: ['contains'],
    });
  });

  it('judges the baseline by the same scorers when some were deliberately left out', () => {
    // q failed in the baseline only because of the judge, r passed only thanks to it.
    const baseline = aReport([
      aResult('q', 'failed', { exact_match: 1, judge: 0 }),
      aResult('r', 'passed', { exact_match: 0.6, judge: 1 }),
    ]);
    const current = aReport([aResult('q', 'passed', { exact_match: 1 }), aResult('r', 'failed', { exact_match: 0.6 })]);

    const comparison = compareWithBaseline(current, baseline, 0.05, ['judge']);

    expect(comparison).toMatchObject({
      ok: true,
      value: { regressed: false, missingScorers: [], newFailures: [], newPasses: [] },
    });
  });

  it('still catches a real regression when scorers are left out', () => {
    const baseline = aReport([aResult('q', 'passed', { exact_match: 1, judge: 1 })]);
    const current = aReport([aResult('q', 'failed', { exact_match: 0 })]);

    expect(compareWithBaseline(current, baseline, 0.05, ['judge'])).toMatchObject({
      value: { regressed: true, newFailures: ['q'], droppedMetrics: ['pass_rate', 'exact_match'] },
    });
  });

  it('refuses to compare against a different dataset version', () => {
    expect(compareWithBaseline(aReport([], 'new'), aReport([], 'old'), 0.05)).toMatchObject({
      ok: false, error: expect.stringContaining('different dataset'),
    });
  });

  it('matches repeated inputs one to one', () => {
    const repeated = (second: 'passed' | 'failed') => aReport([aResult('q', 'passed'), aResult('q', second)]);

    expect(compare(repeated('failed'), repeated('passed')).newFailures).toEqual(['q']);
  });
});

describe('gate', () => {
  it('names every cause of a regression', () => {
    const baseline = aReport([aResult('q', 'passed', { exact_match: 1, contains: 1 })]);
    const comparison = compare(aReport([aResult('q', 'failed', { exact_match: 0 })]), baseline);

    expect(gate(aReport([]), { minimumPassRate: 0, comparison })).toEqual([
      'regression against the baseline: not scored this time: contains; fell: pass_rate, exact_match; 1 case newly failing',
    ]);
  });

  it('fails on a low pass rate, a regression, or an unreliable run', () => {
    expect(gate(twenty(1), { minimumPassRate: 0.8 })).toEqual([]);
    expect(gate(twenty(5), { minimumPassRate: 0.8 })).toEqual(['pass rate 75.0% is below 80.0%']);
    expect(gate(twenty(1), { minimumPassRate: 0.8, comparison: compare(twenty(1), twenty(0)) })).toEqual([
      'regression against the baseline: 1 case newly failing',
    ]);
    expect(gate({ ...twenty(0), unreliable: true }, { minimumPassRate: 0 })).toEqual([
      'run is unreliable: too many cases errored',
    ]);
  });
});
