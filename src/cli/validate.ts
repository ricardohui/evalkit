import type { DatasetSource } from '../datasets/loader.ts';
import { datasetStats } from '../datasets/operations.ts';
import { validateDataset } from '../datasets/validation.ts';
import { failure, success, type Result } from '../result.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const VALIDATE_USAGE = 'usage: evalkit validate <dataset.json|dataset.jsonl>';

export async function validateCommand(args: string[], loadDataset: DatasetSource): Promise<Result<CommandOutcome, string>> {
  const [path] = args;
  if (path === undefined) return failure(VALIDATE_USAGE);
  const dataset = await loadDataset(path);
  if (!dataset.ok) return dataset;

  const issues = validateDataset(dataset.value);
  const { name, total, withExpected, tags } = datasetStats(dataset.value);
  const lines = [
    ...issues.map(({ severity, caseNumber, message }) =>
      `${severity}: ${caseNumber === undefined ? '' : `case ${caseNumber}: `}${message}`),
    `${name}: ${total} cases, ${withExpected} with expected`,
    `tags: ${Object.entries(tags).map(([tag, count]) => `${tag}=${count}`).join(', ') || 'none'}`,
  ];
  const hasError = issues.some((issue) => issue.severity === 'error');
  return success({ output: lines.join('\n'), exitCode: hasError ? EXIT_FAILED_CHECK : EXIT_PASSED });
}
