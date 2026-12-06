import type { ModelFailure, ModelRequest, ModelRunner } from '../../src/model-runners/model-runner.ts';
import { failure, success } from '../../src/result.ts';

type Answer = string | ModelFailure;

export function aModelAnswering(answer: Answer | ((request: ModelRequest) => Answer), ...later: Answer[]) {
  const requests: ModelRequest[] = [];
  const runner: ModelRunner = {
    id: 'fake',
    async complete(request) {
      requests.push(request);
      const given = typeof answer === 'function' ? answer(request) : [answer, ...later][requests.length - 1] ?? [answer, ...later].at(-1)!;
      return typeof given === 'string'
        ? success({
            text: given,
            usage: { inputTokens: 10, outputTokens: 5 },
            costUsd: 0.01,
            latencyMs: 1,
            settingsNotApplied: request.temperature === undefined ? [] : ['temperature' as const],
          })
        : failure(given);
    },
  };
  return { runner, requests };
}

export const aVerdict = (scores: Record<string, number>) =>
  JSON.stringify({
    scores: Object.fromEntries(Object.entries(scores).map(([name, score]) => [name, { score, reasoning: `${name} is ${score}` }])),
  });
