import { describe, expect, it } from 'vitest';
import { modeResult } from '../../../src/suite/aggregate.ts';
import { correctedInterval, rates, roganGladen } from '../../../src/suite/validation/metrics.ts';

const pairs = (human: 'pass' | 'fail', judge: 'pass' | 'fail' | 'error', count: number) =>
  Array.from({ length: count }, () => ({ human, judge }));

describe('judge error rates and correction', () => {
  it('REQ-193: measures the true pass and true fail rates, counting a judge error as a miss', () => {
    const verdicts = [...pairs('pass', 'pass', 9), ...pairs('pass', 'fail', 1), ...pairs('fail', 'fail', 3), ...pairs('fail', 'error', 1)];

    expect(rates(verdicts)).toEqual({ tpr: 0.9, tnr: 0.75 });
  });

  it.each([
    [0.74, 0.9, 0.9, 0.8],
    [0.05, 0.9, 0.8, 0],
    [0.99, 0.9, 0.9, 1],
  ])('REQ-196: corrects an observed rate of %s with rates %s and %s to %s', (observed, tpr, tnr, corrected) => {
    expect(roganGladen(observed, { tpr, tnr })).toBeCloseTo(corrected, 10);
  });

  it('REQ-196: with a perfect judge, one case always passing and one always failing span 0 to 1', () => {
    const test = [...pairs('pass', 'pass', 30), ...pairs('fail', 'fail', 30)];

    expect(correctedInterval([[true, true], [false, false]], test)).toEqual({ low: 0, high: 1 });
  });

  it('REQ-196: is wider when the judge was measured on few labels', () => {
    const observed = Array.from({ length: 200 }, (_, index) => [index % 2 === 0]);
    const measured = (right: number, wrong: number) => correctedInterval(observed, [
      ...pairs('pass', 'pass', right), ...pairs('pass', 'fail', wrong), ...pairs('fail', 'fail', right), ...pairs('fail', 'pass', wrong),
    ]);
    const width = ({ low, high }: { low: number; high: number }) => high - low;

    expect(width(measured(8, 2))).toBeGreaterThan(width(measured(800, 200)));
  });
});

describe('a mode judged by a measured judge', () => {
  it('REQ-196: reports the corrected rate beside the observed one', () => {
    const judgements = Array.from({ length: 100 }, (_, index) => ({
      caseId: `c${index}`, assessor: 'tone', failureMode: 'rude', reason: '',
      outcome: index < 74 ? ('pass' as const) : ('fail' as const),
    }));
    const test = [...pairs('pass', 'pass', 90), ...pairs('pass', 'fail', 10), ...pairs('fail', 'fail', 90), ...pairs('fail', 'pass', 10)];

    const result = modeResult('rude', 'judge', judgements, { tpr: 0.9, tnr: 0.9, testVerdicts: test });

    expect(result.observedRate).toBeCloseTo(0.74, 10);
    expect(result.rate).toBeCloseTo(0.8, 10);
    expect(result.interval!.low).toBeLessThan(0.8);
    expect(result.interval!.high).toBeGreaterThan(0.8);
  });
});
