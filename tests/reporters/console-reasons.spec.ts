import { describe, expect, it } from 'vitest';
import { textReport } from '../../src/reporters/console.ts';
import { evaluate } from '../../src/runners/base.ts';
import type { Scorer } from '../../src/scorers/base.ts';
import { aCase, aDataset, aSubjectAnswering } from '../support/mothers.ts';

const aScorer = (name: string, score: Awaited<ReturnType<Scorer['score']>>): Scorer => ({
  name,
  required: false,
  config: {},
  score: async () => score,
});

describe('console report', () => {
  it('explains a failed case with the scorers that failed it only', async () => {
    const report = await evaluate({
      dataset: aDataset(aCase('q')),
      subject: aSubjectAnswering({ q: 'a' }),
      scorers: [
        aScorer('good', { kind: 'scored', value: 1, passed: true, reason: 'fine' }),
        aScorer('bad', { kind: 'scored', value: 0, passed: false, reason: 'wrong' }),
        aScorer('skipped', { kind: 'not-applicable', reason: 'nothing to check' }),
      ],
      passThreshold: 0.7,
    });

    expect(textReport(report)).toContain('FAIL q: bad: wrong');
    expect(textReport(report)).not.toContain('nothing to check');
    expect(textReport(report)).not.toContain('good: fine');
  });
});
