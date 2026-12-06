// The saved measurement of a judge, and whether it still describes the judge being run.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../../result.ts';
import type { Provider } from '../../cli/config.ts';
import { informedness, MINIMUM_INFORMEDNESS, type Rates } from './metrics.ts';

const verdict = z.enum(['pass', 'fail']);

const validationSchema = z.object({
  failureMode: z.string(),
  judgeModel: z.string(),
  provider: z.string(),
  promptHash: z.string(),
  trainRecordIds: z.array(z.string()),
  tpr: z.number(),
  tnr: z.number(),
  nTestPass: z.number(),
  nTestFail: z.number(),
  testVerdicts: z.array(z.object({ human: verdict, judge: z.enum(['pass', 'fail', 'error']) })),
  retests: z.number(),
  validatedAt: z.string(),
});

export type JudgeValidation = z.infer<typeof validationSchema>;

export async function readValidation(path: string): Promise<Result<JudgeValidation | undefined, string>> {
  try {
    return success(validationSchema.parse(JSON.parse(await readFile(path, 'utf8'))));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success(undefined);
    return failure(`cannot read validation ${path}: ${(error as Error).message}`);
  }
}

export async function writeJson(path: string, document: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(document, null, 2)}\n`);
}

export type JudgeInUse = {
  readonly model: string;
  readonly provider: Provider;
  readonly promptHash: string;
  readonly minTpr?: number;
  readonly minTnr?: number;
  readonly revalidateAfterDays?: number;
};

export type Standing = {
  // Why this judge may not gate; absent when it may.
  readonly problem?: string;
  // Present when the measured rates still describe this judge well enough to correct by.
  readonly correction?: JudgeValidation;
};

const DEFAULT_MINIMUM_RATE = 0.8;
const DEFAULT_REVALIDATE_DAYS = 28;
const DAY_MS = 86_400_000;

const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;

const shortOf = (name: string, rate: number, minimum = DEFAULT_MINIMUM_RATE) =>
  rate < minimum ? `${name} is below ${percent(minimum)}` : undefined;

export const rateProblem = (measured: Rates, { minTpr, minTnr }: Pick<JudgeInUse, 'minTpr' | 'minTnr'>) =>
  informedness(measured) < MINIMUM_INFORMEDNESS
    ? 'it is no better than chance'
    : shortOf('true pass rate', measured.tpr, minTpr) ?? shortOf('true fail rate', measured.tnr, minTnr);

export function standing(validation: JudgeValidation | undefined, judge: JudgeInUse, now: Date): Standing {
  if (!validation) return { problem: 'has not been validated against human labels' };
  if (validation.judgeModel !== judge.model || validation.provider !== judge.provider) {
    return { problem: 'was validated with another model' };
  }
  if (validation.promptHash !== judge.promptHash) return { problem: 'was validated with another prompt' };
  const correction = informedness(validation) < MINIMUM_INFORMEDNESS ? {} : { correction: validation };
  const days = judge.revalidateAfterDays ?? DEFAULT_REVALIDATE_DAYS;
  if (now.getTime() - Date.parse(validation.validatedAt) > days * DAY_MS) {
    return { problem: `was validated more than ${days} days ago`, ...correction };
  }
  const problem = rateProblem(validation, judge);
  return problem ? { problem: `failed validation: ${problem}`, ...correction } : correction;
}
