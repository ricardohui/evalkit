import { z } from 'zod';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { failure, success, type Result } from '../result.ts';
import type { EvalCase } from '../types.ts';

const INPUTS_TO_AVOID = 10;
const MAX_OUTPUT_TOKENS = 8192;

export type SyntheticRequest = {
  readonly task: string;
  readonly count: number;
  readonly difficulty: string;
  readonly avoid: readonly string[];
};

const draftsSchema = z.array(
  z.object({ input: z.string().min(1), expected: z.string().optional(), tags: z.array(z.string()).default([]) }),
);

export async function generateCases(
  { runner, model }: { runner: ModelRunner; model: string },
  { task, count, difficulty, avoid }: SyntheticRequest,
): Promise<Result<EvalCase[], string>> {
  const reply = await runner.complete({
    model,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    systemPrompt: 'You write evaluation cases. Reply with a JSON array only: [{"input":"<text>","expected":"<ideal answer>","tags":["<tag>"]}]',
    prompt: [
      `Task: ${task}`,
      `Write ${count} ${difficulty} cases.`,
      ...(avoid.length ? [`Do not repeat these inputs:\n${avoid.slice(0, INPUTS_TO_AVOID).join('\n')}`] : []),
    ].join('\n'),
  });
  if (!reply.ok) return failure(`generation failed: ${reply.error.kind}: ${reply.error.detail}`);
  const text = /```(?:json)?\s*([\s\S]*?)```/.exec(reply.value.text)?.[1] ?? reply.value.text;
  try {
    const drafts = draftsSchema.parse(JSON.parse(text));
    return success(
      drafts.slice(0, count).map(({ input, expected, tags }) => ({
        input,
        ...(expected === undefined ? {} : { expected }),
        tags: [...new Set([...tags, 'synthetic'])],
        metadata: { verified: false, difficulty },
      })),
    );
  } catch (error) {
    return failure(`the model reply is not a list of cases: ${(error as Error).message.slice(0, 200)}`);
  }
}
