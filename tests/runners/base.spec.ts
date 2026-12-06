import { describe, expect, it } from 'vitest';
import { evaluate } from '../../src/runners/base.ts';
import { exactMatch } from '../../src/scorers/deterministic.ts';
import type { Scorer } from '../../src/scorers/base.ts';
import { aCase, aDataset, aSubjectAnswering } from '../support/mothers.ts';

const brokenScorer: Scorer = {
  name: 'broken',
  required: false,
  config: {},
  async score() {
    throw new Error('boom');
  },
};

const run = (scorers: Scorer[], dataset = aDataset(aCase('France?', 'Paris'))) =>
  evaluate({ dataset, subject: aSubjectAnswering({ 'France?': 'paris ' }), scorers, passThreshold: 0.7 });

describe('evaluating a dataset', () => {
  it('passes a matching case and fails a differing one', async () => {
    const report = await run([exactMatch()], aDataset(aCase('France?', 'Paris'), aCase('France?', 'Lyon')));

    expect(report.results.map((result) => result.outcome)).toEqual(['passed', 'failed']);
    expect(report).toMatchObject({ total: 2, passed: 1, failed: 1, errored: 0, passRate: 0.5 });
    expect(report.scorers).toEqual([{ name: 'exact_match', average: 0.5, applicable: 2, notApplicable: 0, errors: 0 }]);
  });

  it('marks a case errored, unscored, when the subject fails', async () => {
    const report = await run([exactMatch()], aDataset(aCase('Spain?', 'Madrid')));

    expect(report.results[0]).toMatchObject({ outcome: 'errored', scores: [] });
    expect(report).toMatchObject({ errored: 1, passRate: 0 });
  });

  it('marks a case errored when a scorer fails, leaving the average unaffected', async () => {
    const report = await run([exactMatch(), brokenScorer]);

    expect(report.results[0]?.outcome).toBe('errored');
    expect(report.scorers[1]).toEqual({ name: 'broken', average: null, applicable: 0, notApplicable: 0, errors: 1 });
  });

  it('marks a case errored when no scorer applies', async () => {
    const report = await run([exactMatch()], aDataset(aCase('France?')));

    expect(report.results[0]).toMatchObject({ outcome: 'errored', error: 'no scorer was applicable' });
  });

  it('fails a case whose required scorer fails despite a passing mean', async () => {
    const always = (name: string): Scorer => ({
      name,
      required: false,
  config: {},
      async score() {
        return { kind: 'scored', value: 1, passed: true, reason: 'fine' };
      },
    });
    const report = await run(
      [{ ...exactMatch(), required: true }, always('a'), always('b'), always('c')],
      aDataset(aCase('France?', 'Lyon')),
    );

    expect(report.results[0]?.outcome).toBe('failed');
  });

  it('flags a run unreliable when more than 5% of cases errored', async () => {
    const report = await run([exactMatch()], aDataset(aCase('Spain?', 'Madrid')));

    expect(report.unreliable).toBe(true);
  });
});

describe('run details', () => {
  it('keeps order while running no more than the concurrency limit', async () => {
    let running = 0;
    let peak = 0;
    const slow = {
      async respond(input: string) {
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setTimeout(resolve, Number(input)));
        running--;
        return { ok: true as const, value: { output: input } };
      },
    };
    const report = await evaluate({
      dataset: aDataset(aCase('30', '30'), aCase('1', '1'), aCase('5', '5')),
      subject: slow, scorers: [exactMatch()], passThreshold: 0.7, maxConcurrency: 2,
    });

    expect(report.results.map((result) => result.evalCase.input)).toEqual(['30', '1', '5']);
    expect(peak).toBe(2);
  });

  it('breaks results down by tag and identifies cases by their whole input', async () => {
    const long = 'x'.repeat(200);
    const report = await run([exactMatch()], aDataset(
      { ...aCase('France?', 'Paris'), tags: ['geo'] },
      aCase(`${long}a`, 'y'),
      aCase(`${long}b`, 'y'),
      { ...aCase('q'), metadata: { id: 'order-1' } },
    ));

    expect(report.tags).toEqual([{ tag: 'geo', total: 1, passed: 1, passRate: 1 }]);
    expect(report.results[1]?.caseId).not.toBe(report.results[2]?.caseId);
    expect(report.results[3]?.caseId).toBe('order-1');
  });
});
