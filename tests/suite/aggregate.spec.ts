import { describe, expect, it } from 'vitest';
import { bootstrapInterval, gateMode, modeResult, type Outcome } from '../../src/suite/aggregate.ts';

const judged = (caseId: string, outcome: Outcome) => ({ caseId, outcome, failureMode: 'm', assessor: 'a', reason: '' });

describe('pass rate of a failure mode', () => {
  it('counts errors as not passed and leaves out what does not apply', () => {
    const mode = modeResult('m', 'code', [judged('a', 'pass'), judged('a', 'error'), judged('b', 'not_applicable')]);

    expect(mode).toMatchObject({ passed: 1, scored: 2, errors: 1, rate: 0.5 });
  });

  it('has no rate when nothing was scored', () => {
    expect(modeResult('m', 'code', [judged('a', 'not_applicable')])).toMatchObject({ rate: null, interval: null });
  });

  it('is certain only when every case agrees', () => {
    expect(bootstrapInterval([[true, true], [true]])).toEqual({ low: 1, high: 1 });
    expect(bootstrapInterval([[true, true, true], [false, false, false]])).toEqual({ low: 0, high: 1 });
  });
});

describe('gating a failure mode', () => {
  const mode = { id: 'm', kind: 'code' as const, passed: 8, scored: 10, errors: 0, rate: 0.8, interval: { low: 0.6, high: 0.9 } };

  it.each([
    [{ minPassRate: 0.8 }, 3, undefined, 'PASS', undefined],
    [{ minPassRate: 0.9 }, 3, undefined, 'FAIL', 'below 90.0%'],
    [{ minPassRate: 0.5, minTrials: 3 }, 1, undefined, 'FAIL', 'needs 3 trials, ran 1'],
    [{ minPassRate: 0.5 }, 3, 0.95, 'FAIL', 'regression from 95.0%'],
    [{ minPassRate: 0.5 }, 3, 0.85, 'PASS', 'down from 85.0%, within noise'],
    [undefined, 3, undefined, 'not gated', undefined],
  ])('threshold %j, %i trials, baseline %s: %s', (threshold, trials, baseline, status, reason) => {
    const gate = gateMode(mode, threshold, trials, baseline);

    expect(gate.status).toBe(status);
    expect(gate.reason).toBe(reason);
  });
});
