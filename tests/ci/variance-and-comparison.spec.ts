import { describe, expect, it } from 'vitest';
import { compareSubjects } from '../../src/ci/subject-comparison.ts';
import { varianceOf } from '../../src/ci/variance.ts';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { scorer } from '../../src/scorers/base.ts';

const reportScoring = (values: Record<string, number>) =>
  evaluate({
    dataset: { name: 'd', cases: Object.keys(values).map((input) => ({ input, metadata: {}, tags: [] })) },
    subject: { respond: async (input) => success({ output: `out ${input} ${values[input]}` }) },
    scorers: [scorer('s', ({ input }) => ({ kind: 'scored', value: values[input]!, passed: values[input]! >= 0.7, reason: '' }))],
    passThreshold: 0.7,
  });

describe('variance over repeated runs', () => {
  it('suggests the largest movement as tolerance and flags cases that flip', async () => {
    const runs = [
      await reportScoring({ a: 0.9, b: 0.8 }),
      await reportScoring({ a: 0.9, b: 0.6 }),
      await reportScoring({ a: 0.9, b: 0.8 }),
    ];

    const variance = varianceOf(runs);

    expect(variance.flaky).toEqual(['b']);
    expect(variance.suggestedTolerance).toBeCloseTo(0.5);
  });
});

describe('subject comparison', () => {
  const cases = ['a', 'b', 'c', 'd'];
  const scoresFor = (passing: string[]) => reportScoring(Object.fromEntries(cases.map((each) => [each, passing.includes(each) ? 1 : 0])));

  it('declares a winner only when at least 3 cases flip in net, showing flips side by side', async () => {
    const clear = compareSubjects(await scoresFor([]), await scoresFor(['a', 'b', 'c']));
    const close = compareSubjects(await scoresFor(['d']), await scoresFor(['a', 'b', 'c']));

    expect(clear.winner).toBe('B');
    expect(clear.flips[0]).toEqual({ input: 'a', passes: 'B', outputA: 'out a 0', outputB: 'out a 1' });
    expect(close.winner).toBeUndefined();
    expect(clear.scorers).toEqual([{ metric: 's', a: 0, b: 0.75 }]);
  });
});
