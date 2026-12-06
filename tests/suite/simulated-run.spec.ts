import { describe, expect, it } from 'vitest';
import { success, failure } from '../../src/result.ts';
import { caseOf, codeAssessor, defineSuite, failureMode, type SuiteCase } from '../../src/suite/define.ts';
import { checks } from '../../src/suite/checks.ts';
import { runSuite } from '../../src/suite/run.ts';
import { targets } from '../../src/suite/targets.ts';
import type { Conversation, Subject } from '../../src/subjects/subject.ts';
import { aModelAnswering } from '../support/models.ts';

const stuck = failureMode({ id: 'stuck', title: 'The conversation went nowhere' });
const reply = (action: object) => JSON.stringify(action);

const returnsAGrinder = (extra: Partial<SuiteCase['input']> = {}): SuiteCase =>
  caseOf({
    id: 'return-without-id',
    input: {
      userMessage: 'I want to return something',
      simulatedUser: { goal: 'return the grinder', facts: ['the order is A200'], maxTurns: 3 },
      ...extra,
    },
  });

const anAgentAskingForTheOrder = (): Subject => ({
  async converse() {
    const asked: string[] = [];
    const conversation: Conversation = {
      async say(message) {
        asked.push(message);
        return success(asked.length === 1
          ? { output: 'Which order?', usage: { model: 'agent', inputTokens: 10, outputTokens: 2, costUsd: 0.5 } }
          : { output: `Return for ${message} processed. R-${message}`, usage: { model: 'agent', inputTokens: 12, outputTokens: 3, costUsd: 0.5 } });
      },
      async end() {},
    };
    return success(conversation);
  },
  respond: async () => failure({ detail: 'not a one-shot agent' }),
});

async function runningWith(subject: Subject, evalCase: SuiteCase, simulatorAnswers: string[]) {
  const suite = defineSuite({
    id: 'simulated',
    target: targets.subject(subject),
    simulator: { model: 'sim-model', provider: 'bedrock' },
    failureModes: [stuck],
    cases: [evalCase],
    assessors: [codeAssessor({ name: 'finished', failureMode: stuck.id, score: checks.goalReached() })],
  });
  const model = aModelAnswering(simulatorAnswers[0]!, ...simulatorAnswers.slice(1));
  const prepared = await suite.target.prepare({ suiteFolder: '.', timeoutMs: 1000, agentRunner: () => { throw new Error('unused'); } });
  if (!prepared.ok) throw new Error(prepared.error);
  const result = await runSuite({
    suite, cases: suite.cases, prepared: prepared.value, trials: 1, maxConcurrency: 1, prices: {},
    modelRunner: () => model.runner,
  });
  return { result, trial: result.trials[0]!, model };
}

describe('running a case with a simulated user', () => {
  it('REQ-208: lets the user answer the agent, and records the whole conversation', async () => {
    const { trial, model } = await runningWith(anAgentAskingForTheOrder(), returnsAGrinder(),
      [reply({ action: 'reply', message: 'A200' }), reply({ action: 'done' })]);

    expect(trial.output).toBe('Return for A200 processed. R-A200');
    expect(trial.conversation).toEqual({ turns: 2, endedBy: 'goal_met' });
    expect(trial.trajectory?.steps).toEqual([
      { type: 'user', content: 'I want to return something' },
      { type: 'response', content: 'Which order?' },
      { type: 'user', content: 'A200' },
      { type: 'response', content: 'Return for A200 processed. R-A200' },
    ]);
    expect(trial.judgements).toMatchObject([{ failureMode: 'stuck', outcome: 'pass' }]);
    expect(model.requests[0]!.model).toBe('sim-model');
  });

  it('REQ-208: counts the simulated user in the cost of the trial', async () => {
    const { trial, result } = await runningWith(anAgentAskingForTheOrder(), returnsAGrinder(),
      [reply({ action: 'reply', message: 'A200' }), reply({ action: 'done' })]);

    expect(trial.usage.map(({ model }) => model)).toEqual(['agent', 'sim-model', 'sim-model']);
    expect(result.costUsd).toBeCloseTo(1.02);
  });

  it('REQ-209: a conversation that hits the turn limit fails the goal check', async () => {
    const { trial } = await runningWith(anAgentAskingForTheOrder(), returnsAGrinder(),
      [reply({ action: 'reply', message: 'A200' })]);

    expect(trial.conversation).toEqual({ turns: 3, endedBy: 'turn_limit' });
    expect(trial.judgements).toMatchObject([{ outcome: 'fail', reason: expect.stringContaining('3 turns') }]);
  });

  it('reports a target that cannot hold a conversation', async () => {
    const { trial } = await runningWith({ respond: async () => success({ output: 'x' }) }, returnsAGrinder(), [reply({ action: 'done' })]);

    expect(trial.error).toBe('this case needs a simulated user, which the target cannot talk to');
  });

  it('reports a simulated user whose model fails, without a verdict on the agent', async () => {
    const { trial } = await runningWith(anAgentAskingForTheOrder(), returnsAGrinder(), ['not json']);

    expect(trial.error).toContain('the simulated user did not reply with JSON');
    expect(trial.judgements).toMatchObject([{ outcome: 'error' }]);
  });
});
