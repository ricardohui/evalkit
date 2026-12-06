import { describe, expect, it } from 'vitest';
import { gate } from '../../src/ci/gate.ts';
import { textReport } from '../../src/reporters/console.ts';
import { success } from '../../src/result.ts';
import { evaluate, type Evaluation } from '../../src/runners/base.ts';
import { scorer } from '../../src/scorers/base.ts';
import type { Usage } from '../../src/types.ts';

const judge = scorer('judge', () => ({
  kind: 'scored', value: 1, passed: true, reason: 'ok',
  modelCalls: [{ model: 'big', inputTokens: 1_000_000, outputTokens: 0 }],
}));

const run = (usage: Usage, options: Partial<Evaluation> = {}) =>
  evaluate({
    dataset: { name: 'd', cases: ['a', 'b', 'c'].map((input) => ({ input, metadata: {}, tags: [] })) },
    subject: { respond: async () => success({ output: 'o', usage }) },
    scorers: [judge],
    passThreshold: 0.7,
    maxConcurrency: 1,
    ...options,
  });

const prices = { small: { inputPerMillion: 1, outputPerMillion: 2 }, big: { inputPerMillion: 3, outputPerMillion: 15 } };
const aMillionEach = { model: 'small', inputTokens: 1_000_000, outputTokens: 1_000_000 };

describe('cost', () => {
  it('prefers the reported cost, then the price table, else leaves it unknown', async () => {
    const reported = await run({ ...aMillionEach, costUsd: 0.5 }, { prices });
    const estimated = await run(aMillionEach, { prices });
    const unknown = await run(aMillionEach);

    expect(reported.cost.subject.costUsd).toBeCloseTo(1.5);
    expect(estimated.cost.subject.costUsd).toBeCloseTo(9);
    expect(unknown.cost.subject).toMatchObject({ costUsd: 0, callsWithUnknownCost: 3 });
  });

  it('totals spend by model and by scorer', async () => {
    const report = await run(aMillionEach, { prices });

    expect(report.spend.byModel).toMatchObject({ small: { calls: 3 }, big: { calls: 3 } });
    expect(report.spend.byScorer['judge']?.costUsd).toBeCloseTo(9);
    expect(textReport(report)).toContain('big: 3 calls, $9.0000');
  });

  it('stops starting cases once the budget is reached, and such a run cannot pass a gate', async () => {
    const report = await run(aMillionEach, { prices, budgetUsd: 5 });

    expect(report).toMatchObject({ total: 1, skippedForBudget: 2 });
    expect(textReport(report)).toContain('INCOMPLETE: budget reached, 2 cases not run');
    expect(gate(report, { minimumPassRate: 0 })).toContain('run is incomplete: the budget stopped it');
  });

  it('warns that a budget cannot see calls of unknown cost', async () => {
    const report = await run(aMillionEach, { budgetUsd: 5 });

    expect(textReport(report)).toContain('the budget does not count 6 calls of unknown cost');
  });

  it('flags cases whose subject cost exceeds the per-request budget', async () => {
    const report = await run(aMillionEach, { prices, requestBudgetUsd: 2 });

    expect(report.overRequestBudget).toHaveLength(3);
    expect(textReport(report)).toContain('3 cases over the per-request budget');
  });
});
