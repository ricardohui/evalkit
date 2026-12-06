import { describe, expect, it } from 'vitest';
import { multiTurnCoherence, taskCompletion, toolCorrectness, trajectoryEfficiency } from '../../src/scorers/agent.ts';
import { aModelAnswering } from '../support/models.ts';
import { scoring } from '../support/scoring.ts';
import { aCall, aTrajectory } from '../support/trajectories.ts';

const expecting = (expected_tools: string[], ...calls: string[]) => ({
  metadata: { expected_tools },
  trajectory: aTrajectory(calls.map((tool) => aCall(tool))),
});

describe('tool correctness', () => {
  it('counts repeated calls and reports missing and extra ones', async () => {
    const score = await scoring(toolCorrectness(), 'o', expecting(['search', 'search'], 'search', 'mail'));

    expect(score).toMatchObject({ value: 0.5, passed: false, reason: 'missing: search; extra: mail' });
  });

  it('ignores order unless strict', async () => {
    const swapped = expecting(['a', 'b'], 'b', 'a');

    expect(await scoring(toolCorrectness(), 'o', swapped)).toMatchObject({ value: 1, passed: true });
    expect(await scoring(toolCorrectness({ strictOrder: true }), 'o', swapped)).toMatchObject({ value: 0.5, passed: false });
  });

  it('fails any call when none is expected', async () => {
    expect(await scoring(toolCorrectness(), 'o', expecting([], 'a'))).toMatchObject({ value: 0, passed: false });
    expect(await scoring(toolCorrectness(), 'o', expecting([]))).toMatchObject({ value: 1, passed: true });
  });

  it('fails calls with the wrong arguments', async () => {
    const judged = {
      metadata: { expected_tools: ['lookup'], expected_args: [{ id: '1' }] },
      trajectory: aTrajectory([aCall('lookup', { id: '2' })]),
    };

    expect(await scoring(toolCorrectness(), 'o', judged)).toMatchObject({ passed: false, reason: 'wrong arguments: lookup' });
  });

  it('is not applicable without a trajectory or expected tools', async () => {
    expect(await scoring(toolCorrectness(), 'o', { metadata: { expected_tools: [] } })).toMatchObject({ kind: 'not-applicable' });
    expect(await scoring(toolCorrectness(), 'o', { trajectory: aTrajectory([]) })).toMatchObject({ kind: 'not-applicable' });
  });
});

describe('trajectory efficiency', () => {
  const efficiency = (judged: object) => scoring(trajectoryEfficiency(), 'o', judged);

  it('scores an optimal path 1', async () => {
    expect(await efficiency(expecting(['a', 'b'], 'a', 'b'))).toMatchObject({ value: 1, passed: true });
  });

  it('penalises redundant calls and agent errors but not infrastructure errors', async () => {
    const failing = (origin: 'agent' | 'infrastructure') => ({
      trajectory: aTrajectory([aCall('a', {}, { message: 'x', origin })]),
    });

    expect(await efficiency(failing('infrastructure'))).toMatchObject({ value: 1 });
    expect(await efficiency(failing('agent'))).toMatchObject({ value: expect.closeTo(0.96) });
    expect(await efficiency(expecting(['a'], 'a', 'a'))).toMatchObject({ value: expect.closeTo(0.3 * (7 / 8) + 0.25 + 0.16) });
  });

  it('fails a run over its iteration or tool call limit', async () => {
    const looping = { metadata: { max_iterations: 2 }, trajectory: aTrajectory([aCall('a')], 3) };

    expect(await efficiency(looping)).toMatchObject({ passed: false });
    expect(await efficiency(expecting([], 'a', 'b', 'c', 'd', 'e', 'f'))).toMatchObject({ passed: false });
  });
});

describe('agent judges', () => {
  const judged = { trajectory: aTrajectory([aCall('lookup')]) };
  const judging = (reply: object) => ({ runner: aModelAnswering(JSON.stringify(reply)).runner, model: 'm' });

  it('task completion accepts only the five scale points and passes at 0.75', async () => {
    expect(await scoring(taskCompletion(judging({ score: 0.75, reasoning: 'mostly' })), 'o', judged)).toMatchObject({ passed: true });
    expect(await scoring(taskCompletion(judging({ score: 0.6, reasoning: 'r' })), 'o', judged)).toMatchObject({ kind: 'error' });
  });

  it('coherence lists issues and needs a score', async () => {
    const incoherent = judging({ coherence_score: 0.5, issues: [{ type: 'repetition', description: 'asked twice' }], reasoning: 'r' });

    expect(await scoring(multiTurnCoherence(incoherent), 'o', judged)).toMatchObject({
      passed: false, reason: 'r; repetition: asked twice',
    });
    expect(await scoring(multiTurnCoherence(judging({ issues: [] })), 'o', judged)).toMatchObject({ kind: 'error' });
    expect(await scoring(multiTurnCoherence(incoherent), 'o')).toMatchObject({ kind: 'not-applicable' });
  });
});
