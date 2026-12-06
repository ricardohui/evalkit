import { describe, expect, it } from 'vitest';
import { agreementOf, goldCheck } from '../../src/annotation/agreement.ts';
import { calibrationCases, createBatch, goldenCandidates, isComplete, pendingFor, type Batch } from '../../src/annotation/batch.ts';

const aResult = (index: number, passed: boolean, values: number[] = [passed ? 1 : 0]) => ({
  caseId: `c${index}`,
  evalCase: { input: `in${index}`, expected: 'e', metadata: {}, tags: [] },
  output: `out${index}`,
  outcome: passed ? ('passed' as const) : ('failed' as const),
  latencyMs: 1,
  scores: values.map((value, each) => ({ scorer: each === 0 ? 'judge' : `s${each}`, kind: 'scored' as const, value, passed, reason: '' })),
});

const results = Array.from({ length: 200 }, (_, index) => aResult(index, index % 2 === 0));

const aBatch = (ids: string[], annotations: [string, string, number][], gold: Record<string, number> = {}): Batch => ({
  name: 'b',
  createdAt: 'now',
  items: ids.map((id) => ({ id, input: id, output: 'o', expected: 'e', automated: [{ scorer: 'judge', value: 0.8 }], ...(id in gold ? { goldScore: gold[id]! } : {}) })),
  annotations: annotations.map(([itemId, annotator, score]) => ({ itemId, annotator, score, at: 'now' })),
});

describe('creating a batch', () => {
  it('takes at most 50 items, 70% failures by default, with the case identity', () => {
    const { items } = createBatch('b', results, { strategy: 'mixed' });

    expect(items).toHaveLength(50);
    expect(items.filter((item) => Number(item.id.slice(1)) % 2 === 1)).toHaveLength(35);
  });

  it('orders by scorer disagreement, ignoring spreads under 0.3', () => {
    const mixed = [aResult(1, true, [1, 0.8]), aResult(2, true, [1, 0.5]), aResult(3, false, [1, 0])];

    expect(createBatch('b', mixed, { strategy: 'disagreement' }).items.map((item) => item.id)).toEqual(['c3', 'c2']);
  });

  it('hides gold questions among 10 to 20% of the items', () => {
    const gold = Array.from({ length: 20 }, (_, index) => ({ input: `g${index}`, output: 'o', score: 4 }));

    const { items } = createBatch('b', results, { strategy: 'random', size: 40, gold });
    const hidden = items.filter((item) => item.goldScore !== undefined);

    expect(hidden.length / items.length).toBeGreaterThanOrEqual(0.1);
    expect(hidden.length / items.length).toBeLessThanOrEqual(0.2);
    expect(items).toHaveLength(40);
    expect(items.slice(-hidden.length).every((item) => item.goldScore !== undefined)).toBe(false);
  });
});

describe('progress', () => {
  it('lets each annotator resume where they left off, and completes when every item has an annotation', () => {
    const batch = aBatch(['x', 'y'], [['x', 'ann', 4]]);

    expect(pendingFor(batch, 'ann').map((item) => item.id)).toEqual(['y']);
    expect(pendingFor(batch, 'bob')).toHaveLength(2);
    expect(isComplete(batch)).toBe(false);
    expect(isComplete(aBatch(['x'], [['x', 'ann', 4]]))).toBe(true);
  });
});

describe('agreement', () => {
  it('reports exact and within-one rates, spread, kappa, problem cases and missed targets', () => {
    const batch = aBatch(['a', 'b', 'c', 'd'], [
      ['a', 'ann', 5], ['a', 'bob', 5],
      ['b', 'ann', 4], ['b', 'bob', 3],
      ['c', 'ann', 1], ['c', 'bob', 2],
      ['d', 'ann', 5], ['d', 'bob', 1],
    ]);

    expect(agreementOf(batch)).toEqual({
      items: 4, exact: 0.25, withinOne: 0.75, meanSpread: 1.5, kappa: 0.5, problemCases: ['d'],
      missedTargets: ['within-one', 'mean spread', 'problem cases'],
    });
  });

  it('flags annotators who agree with fewer than 75% of gold questions', () => {
    const batch = aBatch(['g1', 'g2'], [['g1', 'ann', 4], ['g2', 'ann', 4], ['g1', 'bob', 1], ['g2', 'bob', 5]], { g1: 5, g2: 4 });

    expect(goldCheck(batch)).toEqual([
      { annotator: 'ann', answered: 2, agreement: 1, flagged: false },
      { annotator: 'bob', answered: 2, agreement: 0.5, flagged: true },
    ]);
    expect(agreementOf(batch).items).toBe(0);
  });
});

describe('using annotations', () => {
  const batch = aBatch(['good', 'split', 'solo'], [
    ['good', 'ann', 5], ['good', 'bob', 4],
    ['split', 'ann', 5], ['split', 'bob', 2],
    ['solo', 'ann', 5],
  ]);

  it('turns them into judge calibration cases', () => {
    expect(calibrationCases(batch)[0]).toEqual({ caseId: 'good', humanScore: 4.5, judgeScore: 4 });
  });

  it('proposes golden cases only from agreed, high, twice-reviewed items', () => {
    expect(goldenCandidates(batch).map((each) => each.input)).toEqual(['good']);
  });
});
