import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { RecordedReport } from '../types.ts';

const comparedParts = z.looseObject({
  datasetName: z.string(),
  passRate: z.number(),
  scorers: z.array(z.looseObject({ name: z.string(), average: z.number().nullable() })),
  results: z.array(z.looseObject({ caseId: z.string(), outcome: z.enum(['passed', 'failed', 'errored']) })),
  run: z.looseObject({ datasetChecksum: z.string() }),
});

export async function loadBaseline(path: string): Promise<Result<RecordedReport, string>> {
  try {
    const document: unknown = JSON.parse(await readFile(path, 'utf8'));
    const parsed = comparedParts.safeParse(document);
    return parsed.success
      ? success(document as RecordedReport)
      : failure(`${path} is not a saved report: ${z.prettifyError(parsed.error)}`);
  } catch (error) {
    return failure(`cannot read baseline ${path} (create one with --save-golden): ${(error as Error).message}`);
  }
}
