import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { Subject, SubjectResponse } from './subject.ts';
import { trajectorySchema } from './trajectory.ts';

const responseSchema = z.union([
  z.string().transform((output): SubjectResponse => ({ output })),
  z.object({
    output: z.string(),
    trajectory: trajectorySchema.optional(),
    contexts: z.array(z.string()).optional(),
    usage: z
      .object({
        model: z.string().optional(),
        inputTokens: z.number(),
        outputTokens: z.number(),
        costUsd: z.number().optional(),
      })
      .optional(),
  }),
]);

type Answer = (input: string) => unknown;

export async function moduleSubject(specification: string): Promise<Result<Subject, string>> {
  const [path = '', exportName = 'default'] = specification.split('#');
  let loaded: Record<string, unknown>;
  try {
    loaded = await import(pathToFileURL(resolve(path)).href);
  } catch (error) {
    return failure(`cannot load subject module ${path}: ${(error as Error).message}`);
  }
  const answer = loaded[exportName];
  if (typeof answer !== 'function') return failure(`${path} has no function export "${exportName}"`);

  return success(functionSubject(answer as Answer));
}

export function functionSubject(answer: Answer): Subject {
  return {
    async respond(input) {
      const parsed = responseSchema.safeParse(await answer(input));
      return parsed.success
        ? success(parsed.data as SubjectResponse)
        : failure({ detail: `subject must return a string or { output, usage?, trajectory?, contexts? }: ${z.prettifyError(parsed.error)}` });
    },
  };
}
