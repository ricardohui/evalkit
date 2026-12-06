import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { RecordedReport } from '../types.ts';

export async function saveReport(report: RecordedReport, path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`);
}
