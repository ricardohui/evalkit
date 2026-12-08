import { isSuiteResult } from './compare-suite-runs.ts';
import { failedCaseFrom } from './suite-failure.ts';
import { identityOf } from '../runners/case-id.ts';
import { parseArgs } from 'node:util';
import { diffDatasets } from '../datasets/diff.ts';
import type { DatasetSource } from '../datasets/loader.ts';
import { datasetStats } from '../datasets/operations.ts';
import type { datasetRegistry } from '../datasets/registry.ts';
import { failure, success, type Result } from '../result.ts';
import type { Dataset } from '../types.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const DATASET_USAGE = [
  'usage: evalkit dataset register <file> --version <label> --changelog <text> [--name <name>]',
  '       evalkit dataset history <name>',
  '       evalkit dataset add-failure <suite-result.json> --case <caseId> --name <name> --version <label> --changelog <text> [--expected <text>]',
].join('\n');
export const COMPARE_USAGE = 'usage: evalkit compare <datasetA> <datasetB>';

type Dependencies = {
  readonly registry: ReturnType<typeof datasetRegistry>;
  readonly loadDataset: DatasetSource;
};

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

export async function datasetCommand(args: string[], dependencies: Dependencies): Promise<Result<CommandOutcome, string>> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: {
        version: { type: 'string' },
        changelog: { type: 'string' },
        name: { type: 'string' },
        case: { type: 'string' },
        expected: { type: 'string' },
      },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${DATASET_USAGE}`);
  }
  const { values, positionals: [action, subject] } = parsed;
  const { registry, loadDataset } = dependencies;
  if (subject === undefined) return failure(DATASET_USAGE);

  const registered = async (dataset: Dataset) => {
    if (!values.version || !values.changelog) return failure(`--version and --changelog are required\n${DATASET_USAGE}`);
    const version = await registry.register(dataset, values.version, values.changelog);
    return version.ok ? done(`registered ${dataset.name}@${version.value.label}: ${version.value.caseCount} cases`) : version;
  };

  if (action === 'register') {
    const loaded = await loadDataset(subject);
    return loaded.ok ? registered({ ...loaded.value, name: values.name ?? loaded.value.name }) : loaded;
  }
  if (action === 'history') {
    const versions = await registry.history(subject);
    if (!versions.ok) return versions;
    return done(versions.value.map((each) => `${each.label}  ${each.createdAt}  ${each.caseCount} cases  ${each.changelog}`).join('\n') || 'no versions');
  }
  if (action === 'add-failure') {
    if (!values.name || !values.case) return failure(`--name and --case are required\n${DATASET_USAGE}`);
    if (await isSuiteResult(subject)) {
      const fromSuite = await failedCaseFrom(subject, values.case, values.expected);
      if (!fromSuite.ok) return fromSuite;
      const existing = await registry.load(values.name);
      if (!existing.ok) return existing;
      const kept = existing.value.cases.filter((each) => identityOf(each) !== identityOf(fromSuite.value));
      return registered({ name: values.name, cases: [...kept, fromSuite.value] });
    }
    return failure(`${subject} is not a suite result\n${DATASET_USAGE}`);
  }
  return failure(DATASET_USAGE);
}

export async function compareCommand(args: string[], loadDataset: DatasetSource): Promise<Result<CommandOutcome, string>> {
  const [first, second] = args;
  if (first === undefined || second === undefined) return failure(COMPARE_USAGE);
  const before = await loadDataset(first);
  if (!before.ok) return before;
  const after = await loadDataset(second);
  if (!after.ok) return after;
  const describe = (reference: string, dataset: Dataset) => {
    const { total, withExpected, tags } = datasetStats(dataset);
    const listed = Object.entries(tags).map(([tag, count]) => `${tag}=${count}`).join(', ');
    return `${reference}: ${total} cases, ${withExpected} with expected, tags: ${listed || 'none'}`;
  };
  const { added, removed, changedExpected, changedTags } = diffDatasets(before.value, after.value);
  const listed = (label: string, inputs: readonly string[]) => inputs.map((input) => `${label}: ${input}`);
  const differences = [
    ...listed('added', added),
    ...listed('removed', removed),
    ...listed('expected changed', changedExpected),
    ...listed('tags changed', changedTags),
  ];
  return done([describe(first, before.value), describe(second, after.value), ...(differences.length ? differences : ['no differences'])].join('\n'));
}
