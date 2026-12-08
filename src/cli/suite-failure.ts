import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { EvalCase } from '../types.ts';

const resultSchema = z.object({
  trials: z.array(z.object({
    caseId: z.string(),
    input: z.string().optional(),
    output: z.string().optional(),
    judgements: z.array(z.object({ outcome: z.string() })),
  })),
});

// The case as a dataset case: what was asked, the answer that went wrong, and the right answer if given.
export async function failedCaseFrom(path: string, caseId: string, expected?: string): Promise<Result<EvalCase, string>> {
  let trials: z.infer<typeof resultSchema>['trials'];
  try {
    trials = resultSchema.parse(JSON.parse(await readFile(path, 'utf8'))).trials;
  } catch (error) {
    return failure(`cannot read ${path}: ${(error as Error).message}`);
  }
  const mine = trials.filter((trial) => trial.caseId === caseId);
  if (mine.length === 0) return failure(`the result has no case ${caseId}`);
  const trial = mine.find((each) => each.judgements.some(({ outcome }) => outcome === 'fail')) ?? mine[0]!;
  if (trial.input === undefined) return failure('this result does not record case inputs; run the suite again');
  return success({
    input: trial.input,
    ...(expected === undefined ? {} : { expected }),
    metadata: { id: caseId, failed_output: trial.output ?? null },
    tags: ['from-failure'],
  });
}
