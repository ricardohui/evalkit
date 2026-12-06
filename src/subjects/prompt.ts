import type { ModelRunner } from '../model-runners/model-runner.ts';
import { failure, success } from '../result.ts';
import type { Subject } from './subject.ts';

export function promptSubject(
  runner: ModelRunner,
  prompt: { model: string; systemPrompt?: string },
): Subject {
  return {
    async respond(input) {
      const reply = await runner.complete({ ...prompt, prompt: input });
      return reply.ok
        ? success({
            output: reply.value.text,
            usage: {
              model: prompt.model,
              ...reply.value.usage,
              ...(reply.value.costUsd === undefined ? {} : { costUsd: reply.value.costUsd }),
            },
          })
        : failure({ detail: `${reply.error.kind}: ${reply.error.detail}` });
    },
  };
}
