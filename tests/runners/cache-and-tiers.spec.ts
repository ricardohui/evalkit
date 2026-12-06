import { describe, expect, it } from 'vitest';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { scorer, type Score, type Scorer } from '../../src/scorers/base.ts';
import { cached, memoryStore, scoreCache } from '../../src/scorers/cached.ts';
import { scoring } from '../support/scoring.ts';

const aJudge = (verdict: Score, config: Record<string, unknown> = { model: 'j' }) => {
  const seen: string[] = [];
  const judge = scorer('judge', ({ output }) => (seen.push(output), verdict), config);
  return { judge, seen };
};

const good: Score = { kind: 'scored', value: 1, passed: true, reason: 'ok', modelCalls: [{ inputTokens: 1, outputTokens: 1 }] };

describe('score cache', () => {
  it('asks the judge once per distinct input, without charging for a hit', async () => {
    const cache = scoreCache(memoryStore());
    const { judge, seen } = aJudge(good);
    const scorer = cached(judge, cache);

    await scoring(scorer, 'a');
    const again = await scoring(scorer, 'a');
    await scoring(scorer, 'b');

    expect(seen).toEqual(['a', 'b']);
    expect(again).toMatchObject({ value: 1 });
    expect(again.modelCalls).toBeUndefined();
    expect(cache.statistics()).toEqual({ hits: 1, misses: 2 });
  });

  it.each([
    ['the judge model', (judge: Scorer) => ({ ...judge, config: { model: 'other' } }), {}],
    ['the expected answer', (judge: Scorer) => judge, { expected: 'x' }],
    ['the metadata', (judge: Scorer) => judge, { metadata: { a: 1 } }],
    ['the contexts', (judge: Scorer) => judge, { contexts: ['c'] }],
  ])('misses when %s changes', async (_, change, judged) => {
    const cache = scoreCache(memoryStore());
    const { judge, seen } = aJudge(good);

    await scoring(cached(judge, cache), 'a');
    await scoring(cached(change(judge), cache), 'a', judged);

    expect(seen).toHaveLength(2);
  });

  it('never caches an error', async () => {
    const { judge, seen } = aJudge({ kind: 'error', reason: 'down' });
    const scorer = cached(judge, scoreCache(memoryStore()));

    await scoring(scorer, 'a');
    await scoring(scorer, 'a');

    expect(seen).toHaveLength(2);
  });
});

describe('tiered runs', () => {
  const run = async (cheapValue: number, tiered: boolean) => {
    const { judge, seen } = aJudge(good);
    const cheap = scorer('cheap', () => ({ kind: 'scored', value: cheapValue, passed: false, reason: 'r' }));
    const report = await evaluate({
      dataset: { name: 'd', cases: [{ input: 'i', metadata: {}, tags: [] }] },
      subject: { respond: async () => success({ output: 'o' }) },
      scorers: [judge, cheap],
      passThreshold: 0.1,
      tiered,
    });
    return { report, calls: seen.length };
  };

  it('skips judges and fails the case when the cheap scorers average below 0.3', async () => {
    const { report, calls } = await run(0.2, true);

    expect(calls).toBe(0);
    expect(report).toMatchObject({ failed: 1, skippedExpensive: 1 });
    expect(report.results[0]?.scores[0]).toMatchObject({ scorer: 'judge', kind: 'not-applicable' });
  });

  it('runs judges when the cheap scorers do well enough, or when not tiered', async () => {
    expect((await run(0.3, true)).calls).toBe(1);
    expect((await run(0, false)).calls).toBe(1);
  });
});
