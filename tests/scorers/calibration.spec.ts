import { describe, expect, it } from 'vitest';
import { calibrate } from '../../src/scorers/calibration.ts';

const pairs = (...scores: [number, number][]) =>
  scores.map(([human, judge], index) => ({ caseId: `c${index}`, humanScore: human, judgeScore: judge }));

describe('calibration', () => {
  it('measures agreement between a judge and people', () => {
    const report = calibrate(pairs([1, 1], [3, 4], [5, 3]));

    expect(report).toMatchObject({
      ok: true,
      value: { total: 3, agreement: 2 / 3, meanAbsoluteError: 1, bias: -1 / 3, disagreements: ['c2'] },
    });
    expect(report.ok && report.value.missedTargets).toContain('agreement');
  });

  it('leaves correlation undefined without variance, and rejects no cases', () => {
    const flat = calibrate(pairs([3, 3], [3, 3]));

    expect(flat.ok && flat.value.correlation).toBeNull();
    expect(flat.ok && flat.value.missedTargets).toEqual(['correlation']);
    expect(calibrate([])).toMatchObject({ ok: false });
  });
});
