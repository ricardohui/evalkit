import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { percent } from '../ci/gate.ts';
import { failure, success, type Result } from '../result.ts';
import { calibrate } from '../scorers/calibration.ts';
import { loadConfig } from './config.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const CALIBRATE_USAGE = 'usage: evalkit calibrate <calibration.json>';
export const LATEST_CALIBRATION = 'calibration.json';

const humanScale = z.number().min(1).max(5);

const calibrationFile = z.object({
  judgeModel: z.string().min(1),
  rubric: z.unknown().optional(),
  cases: z.array(z.object({ caseId: z.string(), humanScore: humanScale, judgeScore: humanScale })),
});

export async function calibrateCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const [path] = args;
  if (path === undefined) return failure(CALIBRATE_USAGE);
  const config = await loadConfig();
  if (!config.ok) return config;
  let document: unknown;
  try {
    document = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    return failure(`cannot read ${path}: ${(error as Error).message}`);
  }
  const parsed = calibrationFile.safeParse(document);
  if (!parsed.success) return failure(`${path}: ${z.prettifyError(parsed.error)}`);
  const report = calibrate(parsed.data.cases);
  if (!report.ok) return report;

  const { judgeModel, rubric } = parsed.data;
  const savedAt = new Date().toISOString();
  const target = join(config.value.goldenDir, LATEST_CALIBRATION);
  await mkdir(config.value.goldenDir, { recursive: true });
  await writeFile(target, `${JSON.stringify({ savedAt, judgeModel, rubric, ...report.value }, null, 2)}\n`);

  const { total, agreement, meanAbsoluteError, correlation, bias, disagreements, missedTargets } = report.value;
  const lines = [
    `${total} cases, judge ${judgeModel}`,
    `agreement ${percent(agreement)}, mean absolute error ${meanAbsoluteError.toFixed(2)}, correlation ${correlation === null ? 'undefined' : correlation.toFixed(2)}, bias ${bias.toFixed(2)}`,
    ...(disagreements.length ? [`disagreements: ${disagreements.join(', ')}`] : []),
    missedTargets.length ? `targets missed: ${missedTargets.join(', ')}` : 'all targets met',
    `saved: ${target}`,
  ];
  return success({ output: lines.join('\n'), exitCode: EXIT_PASSED });
}
