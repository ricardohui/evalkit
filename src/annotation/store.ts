import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { Batch } from './batch.ts';

const score = z.number().int().min(1).max(5);

const batchSchema = z.object({
  name: z.string(),
  createdAt: z.string(),
  source: z.object({ dataset: z.string(), judgeModel: z.string().optional() }).optional(),
  items: z.array(
    z.object({
      id: z.string(),
      input: z.string(),
      output: z.string(),
      expected: z.string().optional(),
      automated: z.array(z.object({ scorer: z.string(), value: z.number() })),
      goldScore: score.optional(),
    }),
  ),
  annotations: z.array(
    z.object({
      itemId: z.string(),
      annotator: z.string(),
      score,
      label: z.string().optional(),
      reasoning: z.string().optional(),
      at: z.string(),
    }),
  ),
});

export const goldSchema = z.array(
  z.object({ input: z.string(), output: z.string(), expected: z.string().optional(), score }),
);

export async function loadBatch(path: string): Promise<Result<Batch, string>> {
  try {
    return success(batchSchema.parse(JSON.parse(await readFile(path, 'utf8'))) as Batch);
  } catch (error) {
    return failure(`cannot read batch ${path}: ${(error as Error).message}`);
  }
}

// Written to a temporary file first so an interrupted save cannot lose earlier answers.
export async function saveBatch(batch: Batch, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, `${JSON.stringify(batch, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}
