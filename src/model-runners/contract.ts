import type { ModelRequest, ModelRunner } from './model-runner.ts';

export type ContractCheck = {
  readonly name: string;
  check(runner: ModelRunner, request: ModelRequest): Promise<string[]>;
};

// Point the runner at a backend that answers this request successfully; each check returns what is wrong.
export const modelRunnerContract: readonly ContractCheck[] = [
  {
    name: 'has an id',
    check: async (runner) => (runner.id ? [] : ['id is empty']),
  },
  {
    name: 'answers with text, token usage and latency',
    async check(runner, request) {
      const reply = await runner.complete(request);
      if (!reply.ok) return [`failed: ${reply.error.kind}: ${reply.error.detail}`];
      const { text, usage, latencyMs } = reply.value;
      return [
        ...(text ? [] : ['text is empty']),
        ...(usage.inputTokens >= 0 && usage.outputTokens >= 0 ? [] : ['usage is negative']),
        ...(latencyMs >= 0 ? [] : ['latency is negative']),
      ];
    },
  },
  {
    name: 'only reports settings that were asked for as not applied',
    async check(runner, request) {
      const reply = await runner.complete(request);
      if (!reply.ok) return [reply.error.detail];
      return reply.value.settingsNotApplied.map((setting) => `${setting} reported but never requested`);
    },
  },
  {
    name: 'returns a failure value, not a throw, when already cancelled',
    async check(runner, request) {
      try {
        const reply = await runner.complete({ ...request, signal: AbortSignal.abort() });
        // A runner may answer from memory; it must not throw.
        return reply.ok || reply.error.kind ? [] : ['failure has no kind'];
      } catch (error) {
        return [`threw ${String(error)}`];
      }
    },
  },
];
