import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import { compareSuiteRuns, type ModeComparison, type RunToCompare } from '../suite/compare.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

const resultSchema = z.object({
  suiteId: z.string(),
  dataset: z.string().optional(),
  target: z.object({ label: z.string(), prompt: z.string().optional() }).optional(),
  trials: z.array(z.object({
    caseId: z.string(),
    judgements: z.array(z.object({ failureMode: z.string(), outcome: z.enum(['pass', 'fail', 'error', 'not_applicable']) })),
  })),
});

type Loaded = RunToCompare & { readonly label?: string };

export const isSuiteResult = async (path: string): Promise<boolean> => {
  try {
    return typeof JSON.parse(await readFile(path, 'utf8')).suiteId === 'string';
  } catch {
    return false;
  }
};

async function load(path: string): Promise<Result<Loaded, string>> {
  try {
    const { target, dataset, ...run } = resultSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    const label = target && [target.label, ...(target.prompt ? [`prompt ${target.prompt}`] : []), ...(dataset ? [`dataset ${dataset}`] : [])].join(', ');
    return success({ ...run, ...(label ? { label } : {}) });
  } catch (error) {
    return failure(`cannot read ${path}: ${(error as Error).message}`);
  }
}

const percent = (rate: number | null) => (rate === null ? 'n/a' : `${(rate * 100).toFixed(1)}%`);
const points = (difference: number) => `${difference >= 0 ? '+' : ''}${(difference * 100).toFixed(1)}`;

function modeLine({ id, a, b, difference, interval, verdict }: ModeComparison): string {
  if (difference === null || interval === null) return `${id}: A ${percent(a)}, B ${percent(b)}: ${verdict}`;
  return `${id}: A ${percent(a)}, B ${percent(b)}, difference ${points(difference)} points (95% interval ${points(interval.low)} to ${points(interval.high)}): ${verdict}`;
}

export async function compareSuiteRunsCommand(firstPath: string, secondPath: string): Promise<Result<CommandOutcome, string>> {
  const first = await load(firstPath);
  if (!first.ok) return first;
  const second = await load(secondPath);
  if (!second.ok) return second;
  if (first.value.suiteId !== second.value.suiteId) {
    return failure(`the two results are from different suites: ${first.value.suiteId} and ${second.value.suiteId}`);
  }
  const { modes, flips } = compareSuiteRuns(first.value, second.value);
  const named = (path: string, { label }: Loaded) => (label ? `${path} (${label})` : path);
  const output = [
    `A: ${named(firstPath, first.value)}`,
    `B: ${named(secondPath, second.value)}`,
    ...modes.map(modeLine),
    ...(flips.length ? ['cases that changed:', ...flips.map((flip) => `  ${flip.caseId} ${flip.failureMode}: A ${flip.a.passed} / ${flip.a.of}, B ${flip.b.passed} / ${flip.b.of}`)] : ['no case changed']),
  ].join('\n');
  return success({ output, exitCode: EXIT_PASSED });
}
