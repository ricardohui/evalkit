import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';

const experimentSchema = z.object({
  id: z.string(),
  description: z.string(),
  at: z.string(),
  model: z.string(),
  promptVersion: z.string().optional(),
  datasetName: z.string(),
  datasetChecksum: z.string(),
  passRate: z.number(),
  scorers: z.record(z.string(), z.number().nullable()),
  regressed: z.boolean(),
  notes: z.string().optional(),
});

export type Experiment = z.infer<typeof experimentSchema>;

export function experimentLog(path: string) {
  async function history(): Promise<Result<Experiment[], string>> {
    try {
      return success(z.array(experimentSchema).parse(JSON.parse(await readFile(path, 'utf8'))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success([]);
      return failure(`cannot read ${path}: ${(error as Error).message}`);
    }
  }
  async function add(experiment: Experiment): Promise<Result<void, string>> {
    const existing = await history();
    if (!existing.ok) return existing;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify([...existing.value, experiment], null, 2)}\n`);
    return success(undefined);
  }
  return { history, add };
}

export const bestExperiment = (experiments: readonly Experiment[], datasetChecksum: string): Experiment | undefined =>
  experiments
    .filter((each) => each.datasetChecksum === datasetChecksum)
    .reduce<Experiment | undefined>((best, each) => (!best || each.passRate > best.passRate ? each : best), undefined);
