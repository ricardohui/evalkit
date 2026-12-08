// The history of suite runs: what was tried, and how each failure mode did.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { SuiteResult } from '../suite/run.ts';

const entrySchema = z.object({
  at: z.string(),
  suiteId: z.string(),
  description: z.string(),
  dataset: z.string().optional(),
  target: z.object({ label: z.string(), model: z.string().optional(), prompt: z.string().optional() }),
  cases: z.number(),
  trialsPerCase: z.number(),
  costUsd: z.number(),
  modes: z.array(z.object({ id: z.string(), passed: z.number(), scored: z.number(), rate: z.number().nullable() })),
});

export type SuiteExperiment = z.infer<typeof entrySchema>;

export const experimentFrom = (result: SuiteResult, description: string): SuiteExperiment => ({
  at: result.startedAt,
  suiteId: result.suiteId,
  description,
  ...(result.dataset === undefined ? {} : { dataset: result.dataset }),
  target: result.target,
  cases: result.cases,
  trialsPerCase: result.trialsPerCase,
  costUsd: result.costUsd,
  modes: result.modes.map(({ id, passed, scored, rate }) => ({ id, passed, scored, rate })),
});

export function suiteExperimentLog(path: string) {
  async function history(): Promise<Result<SuiteExperiment[], string>> {
    try {
      return success(z.array(entrySchema).parse(JSON.parse(await readFile(path, 'utf8'))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success([]);
      return failure(`cannot read ${path}: ${(error as Error).message}`);
    }
  }
  async function add(experiment: SuiteExperiment): Promise<Result<void, string>> {
    const existing = await history();
    if (!existing.ok) return existing;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify([...existing.value, experiment], null, 2)}\n`);
    return success(undefined);
  }
  return { history, add };
}
