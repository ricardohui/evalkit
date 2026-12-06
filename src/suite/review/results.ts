// The parts of a saved Suite result that reviewing and labelling read.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../../result.ts';
import { trajectorySchema } from '../../subjects/trajectory.ts';

const resultSchema = z.object({
  suiteId: z.string(),
  startedAt: z.string(),
  target: z.object({ label: z.string(), model: z.string().optional() }).optional(),
  trials: z.array(z.object({
    caseId: z.string(),
    trial: z.number(),
    output: z.string().optional(),
    contexts: z.array(z.string()).optional(),
    files: z.record(z.string(), z.string()).optional(),
    trajectory: trajectorySchema.optional(),
    latencyMs: z.number().optional(),
    costUsd: z.number().optional(),
    judgements: z.array(z.object({ outcome: z.string() })).optional(),
    conversation: z.object({ turns: z.number(), endedBy: z.enum(['goal_met', 'turn_limit']) }).optional(),
  })),
});

export type SavedResult = z.infer<typeof resultSchema>;
export type SavedTrial = SavedResult['trials'][number];

export async function readResult(path: string, suiteId: string): Promise<Result<SavedResult, string>> {
  let result: SavedResult;
  try {
    result = resultSchema.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    return failure(`cannot read result ${path}: ${(error as Error).message}`);
  }
  return result.suiteId === suiteId ? success(result) : failure(`${path} is from suite ${result.suiteId}, not ${suiteId}`);
}

export const recordIdOf = ({ startedAt }: SavedResult, { caseId, trial }: SavedTrial) => `${startedAt}/${caseId}/${trial}`;
