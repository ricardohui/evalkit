import { describe, expect, it } from 'vitest';
import { success } from '../../src/result.ts';
import { memoryStore, type ScoreStore } from '../../src/scorers/cached.ts';
import { caseOf, defineSuite, failureMode, judgeAssessor } from '../../src/suite/define.ts';
import { runSuite } from '../../src/suite/run.ts';
import { targets } from '../../src/suite/targets.ts';
import type { Subject } from '../../src/subjects/subject.ts';
import { aModelAnswering } from '../support/models.ts';

const rude = failureMode({ id: 'rude', title: 'The answer is rude', fail: 'It insults', pass: 'It is polite' });
const verdict = (answer: 'Pass' | 'Fail') => JSON.stringify({ reasoning: `it is ${answer}`, answer });

const echoing = (prefix = 'echo'): Subject => ({
  respond: async (input: string) => success({ output: `${prefix} ${input}` }),
});

async function running(options: { store?: ScoreStore; model: ReturnType<typeof aModelAnswering>; subject?: Subject; judgeModel?: string }) {
  const suite = defineSuite({
    id: 'cached',
    target: targets.subject(options.subject ?? echoing()),
    failureModes: [rude],
    cases: [caseOf({ id: 'a', input: { userMessage: 'say a' } })],
    assessors: [judgeAssessor({ name: 'tone', failureMode: 'rude', model: options.judgeModel ?? 'judge-1', provider: 'bedrock' })],
  });
  const prepared = await suite.target.prepare({ suiteFolder: '.', timeoutMs: 1000, agentRunner: () => { throw new Error('unused'); } });
  if (!prepared.ok) throw new Error(prepared.error);
  return runSuite({
    suite, cases: suite.cases, prepared: prepared.value, trials: 1, maxConcurrency: 1, prices: {},
    modelRunner: () => options.model.runner,
    ...(options.store ? { judgeCache: options.store } : {}),
  });
}

describe('the judge cache in a suite run', () => {
  it('does not ask the judge again for an answer it already judged, and costs nothing', async () => {
    const store = memoryStore();
    const first = aModelAnswering(verdict('Fail'));
    const second = aModelAnswering(verdict('Pass'));

    await running({ store, model: first });
    const again = await running({ store, model: second });

    expect(first.requests).toHaveLength(1);
    expect(second.requests).toHaveLength(0);
    expect(again.trials[0]!.judgements).toMatchObject([{ failureMode: 'rude', outcome: 'fail', reason: 'it is Fail' }]);
    expect(again.costUsd).toBe(0);
  });

  it('asks again when the answer, or the judge model, is different', async () => {
    const store = memoryStore();
    await running({ store, model: aModelAnswering(verdict('Pass')) });

    const otherAnswer = aModelAnswering(verdict('Pass'));
    await running({ store, model: otherAnswer, subject: echoing('changed') });
    const otherJudge = aModelAnswering(verdict('Pass'));
    await running({ store, model: otherJudge, judgeModel: 'judge-2' });

    expect(otherAnswer.requests).toHaveLength(1);
    expect(otherJudge.requests).toHaveLength(1);
  });

  it('does not remember a judge that failed', async () => {
    const store = memoryStore();
    await running({ store, model: aModelAnswering({ kind: 'provider', message: 'down' } as never) });

    const healthy = aModelAnswering(verdict('Pass'));
    await running({ store, model: healthy });

    expect(healthy.requests).toHaveLength(1);
  });

  it('asks every time when there is no cache', async () => {
    const first = aModelAnswering(verdict('Pass'));
    const second = aModelAnswering(verdict('Pass'));
    await running({ model: first });
    await running({ model: second });

    expect(second.requests).toHaveLength(1);
  });
});
