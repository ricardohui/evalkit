import { failure, type Result } from '../result.ts';
import { compareSuiteRunsCommand, isSuiteResult } from './compare-suite-runs.ts';
import type { CommandOutcome } from './outcome.ts';

export const COMPARE_RUNS_USAGE = 'usage: evalkit compare-runs <resultA.json> <resultB.json>';

export async function compareRunsCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const [first, second] = args;
  if (first === undefined || second === undefined) return failure(COMPARE_RUNS_USAGE);
  for (const path of [first, second]) {
    if (!(await isSuiteResult(path))) return failure(`${path} is not the result of a suite run\n${COMPARE_RUNS_USAGE}`);
  }
  return compareSuiteRunsCommand(first, second);
}
