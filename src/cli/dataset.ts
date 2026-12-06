import { identityOf } from '../runners/case-id.ts';
import { parseArgs } from 'node:util';
import { loadBaseline } from '../ci/baseline.ts';
import { diffDatasets } from '../datasets/diff.ts';
import { saveDataset, type DatasetSource } from '../datasets/loader.ts';
import { datasetStats } from '../datasets/operations.ts';
import type { datasetRegistry } from '../datasets/registry.ts';
import { generateCases } from '../datasets/synthetic.ts';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { failure, success, type Result } from '../result.ts';
import type { Dataset } from '../types.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const DATASET_USAGE = [
  'usage: evalkit dataset register <file> --version <label> --changelog <text> [--name <name>]',
  '       evalkit dataset history <name>',
  '       evalkit dataset add-failure <report.json> --case <caseId> --name <name> --version <label> --changelog <text> [--expected <text>]',
  '       evalkit dataset generate <task description> --model <id> --out <file> [--count <n>] [--difficulty <word>] [--avoid <dataset>]',
].join('\n');
export const COMPARE_USAGE = 'usage: evalkit compare <datasetA> <datasetB>';

type Dependencies = {
  readonly registry: ReturnType<typeof datasetRegistry>;
  readonly loadDataset: DatasetSource;
  readonly runner: () => ModelRunner;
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
        model: { type: 'string' },
        out: { type: 'string' },
        count: { type: 'string' },
        difficulty: { type: 'string' },
        avoid: { type: 'string' },
      },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${DATASET_USAGE}`);
  }
  const { values, positionals: [action, subject] } = parsed;
  const { registry, loadDataset, runner } = dependencies;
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
    const report = await loadBaseline(subject);
    if (!report.ok) return report;
    const found = report.value.results.find((result) => result.caseId === values.case);
    if (!found) return failure(`the report has no case ${values.case}`);
    const current = await registry.load(values.name);
    if (!current.ok) return current;
    const { expected: oldExpected, ...evalCase } = found.evalCase;
    const expected = values.expected ?? oldExpected;
    const added = {
      ...evalCase,
      ...(expected === undefined ? {} : { expected }),
      metadata: { ...evalCase.metadata, failed_output: found.output ?? null },
      tags: [...new Set([...evalCase.tags, 'from-failure'])],
    };
    const kept = current.value.cases.filter((each) => identityOf(each) !== identityOf(added));
    return registered({ name: values.name, cases: [...kept, added] });
  }
  if (action === 'generate') {
    const count = Number(values.count ?? '10');
    if (!values.model || !values.out || !Number.isInteger(count) || count < 1) return failure(DATASET_USAGE);
    const avoid = values.avoid === undefined ? undefined : await loadDataset(values.avoid);
    if (avoid && !avoid.ok) return avoid;
    const cases = await generateCases(
      { runner: runner(), model: values.model },
      { task: subject, count, difficulty: values.difficulty ?? 'mixed', avoid: avoid?.value.cases.map((each) => each.input) ?? [] },
    );
    if (!cases.ok) return cases;
    await saveDataset({ name: 'draft', cases: cases.value }, values.out);
    return done(`wrote ${cases.value.length} draft cases to ${values.out}; check each one before relying on it`);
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
