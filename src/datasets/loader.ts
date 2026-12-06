import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import { withRepoFiles } from './repo.ts';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { Dataset, EvalCase } from '../types.ts';

const caseSchema = z.object({
  input: z.string().refine((input) => input.trim() !== '', 'input is blank'),
  earlierTurns: z.array(z.string().min(1)).min(1).optional(),
  expected: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  tags: z.array(z.string()).default([]),
});

export type DatasetSource = (reference: string) => Promise<Result<Dataset, string>>;

export async function loadDataset(path: string): Promise<Result<Dataset, string>> {
  let entries: Result<unknown[], string>;
  try {
    entries = readEntries(path, await readFile(path, 'utf8'));
  } catch (error) {
    return failure(`cannot read ${path}: ${(error as Error).message}`);
  }
  if (!entries.ok) return entries;
  if (entries.value.length === 0) return failure(`${path} is an empty dataset`);

  const cases: EvalCase[] = [];
  for (const [index, entry] of entries.value.entries()) {
    const parsed = parseCase(entry);
    if (!parsed.ok) return failure(`${path}, case ${index + 1}: ${parsed.error}`);
    const seeded = await withRepoFiles(parsed.value, dirname(path));
    if (!seeded.ok) return failure(`${path}, case ${index + 1}: ${seeded.error}`);
    cases.push(seeded.value);
  }
  return success({ name: basename(path, extname(path)), cases });
}

export function parseCase(entry: unknown): Result<EvalCase, string> {
  const parsed = caseSchema.safeParse(entry);
  if (!parsed.success) return failure(z.prettifyError(parsed.error));
  const { expected, earlierTurns, ...rest } = parsed.data;
  return success({ ...rest, ...(earlierTurns ? { earlierTurns } : {}), ...(expected === undefined ? {} : { expected }) });
}

function readEntries(path: string, text: string): Result<unknown[], string> {
  const isLines = extname(path) === '.jsonl';
  let documents: unknown[];
  try {
    documents = isLines
      ? text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line))
      : [JSON.parse(text)];
  } catch (error) {
    return failure(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  if (isLines) return success(documents);
  const [document] = documents;
  return Array.isArray(document) ? success(document) : failure(`${path} must contain a JSON array of cases`);
}

export const serialiseCases = (cases: readonly EvalCase[]): string =>
  JSON.stringify(
    cases.map(({ input, earlierTurns, expected, metadata, tags }) => ({
      input,
      ...(earlierTurns ? { earlierTurns } : {}),
      ...(expected === undefined ? {} : { expected }),
      ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
      ...(tags.length === 0 ? {} : { tags }),
    })),
    null,
    2,
  );

export async function saveDataset(dataset: Dataset, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${serialiseCases(dataset.cases)}\n`);
}
