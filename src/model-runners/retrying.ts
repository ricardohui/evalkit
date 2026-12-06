import { setTimeout as wait } from 'node:timers/promises';
import type { ModelFailure, ModelRunner } from './model-runner.ts';

const TRANSIENT: ReadonlySet<ModelFailure['kind']> = new Set(['timeout', 'throttled', 'unavailable']);

export function retrying(runner: ModelRunner, { retries, delayMs = 1000 }: { retries: number; delayMs?: number }): ModelRunner {
  return {
    id: runner.id,
    async complete(request) {
      let reply = await runner.complete(request);
      for (let attempt = 1; attempt <= retries; attempt++) {
        if (reply.ok || !TRANSIENT.has(reply.error.kind) || request.signal?.aborted) break;
        await wait(delayMs * 2 ** (attempt - 1));
        reply = await runner.complete(request);
      }
      return reply;
    },
  };
}
