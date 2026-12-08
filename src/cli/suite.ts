import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import type { AgentRunner, Harness } from '../agent-runners/agent-runner.ts';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { retrying } from '../model-runners/retrying.ts';
import { promptRegistry } from '../prompts/registry.ts';
import { experimentFrom, suiteExperimentLog } from '../experiments/suite-log.ts';
import { fileStore } from '../cache/file-store.ts';
import { failure, success, type Result } from '../result.ts';
import { gateMode } from '../suite/aggregate.ts';
import type { Suite } from '../suite/define.ts';
import { loadSuite } from '../suite/load.ts';
import { consoleReport, markdownReport } from '../suite/report.ts';
import { runSuite, type PreparedJudge } from '../suite/run.ts';
import { prepareJudge } from '../suite/validation/setup.ts';
import { loadConfig, type Config, type Provider } from './config.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const SUITE_USAGE =
  'usage: evalkit run <file.eval.ts> [--case <id>]... [--trials <n>] [--report console] [--markdown <file>] [--gate] [--baseline <result.json>] [--no-cache] [--preset pre-merge|nightly|release] [--experiment <description>] [--config <file>]';

export const isSuiteRun = (args: readonly string[]) => args.some((each) => /\.eval\.[mc]?[tj]s$/.test(each));

export type SuiteDependencies = {
  readonly runnerFor: (provider: Provider, config: Config) => ModelRunner;
  readonly agentRunnerFor: (config: Config, harness?: Harness) => AgentRunner;
};

const baselineSchema = z.object({
  suiteId: z.string(),
  modes: z.array(z.object({ id: z.string(), rate: z.number().nullable() })),
});

function parsed(args: string[]) {
  try {
    return success(parseArgs({
      args,
      allowPositionals: true,
      options: {
        case: { type: 'string', multiple: true },
        trials: { type: 'string' },
        report: { type: 'string' },
        markdown: { type: 'string' },
        gate: { type: 'boolean' },
        baseline: { type: 'string' },
        config: { type: 'string' },
        'no-cache': { type: 'boolean' },
        experiment: { type: 'string' },
        preset: { type: 'string' },
      },
    }));
  } catch (error) {
    return failure(`${(error as Error).message}\n${SUITE_USAGE}`);
  }
}

const PRESETS = ['pre-merge', 'nightly', 'release'] as const;
const RELEASE_MIN_TRIALS = 3;
const RELEASE_STRICT_DROP = 0.02;

const codeAssessorsOnly = (suite: Suite): Suite => ({ ...suite, assessors: suite.assessors.filter((each) => each.kind === 'code') });

const modesOnlyJudged = (suite: Suite): string[] => {
  const withCode = new Set(suite.assessors.filter((each) => each.kind === 'code').map((each) => each.failureMode));
  return [...new Set(suite.assessors.map((each) => each.failureMode))].filter((id) => !withCode.has(id));
};

async function prepareJudges(suite: Suite, folder: string): Promise<Result<Map<string, PreparedJudge>, string>> {
  const judges = new Map<string, PreparedJudge>();
  for (const assessor of suite.assessors) {
    if (assessor.kind !== 'judge') continue;
    const mode = suite.failureModes.find((each) => each.id === assessor.failureMode)!;
    const prepared = await prepareJudge(folder, suite.id, mode, assessor);
    if (!prepared.ok) return prepared;
    judges.set(mode.id, prepared.value);
  }
  return success(judges);
}

// A judge cannot hold a release until it has been checked against human labels.
function judgeRefusals({ assessors, thresholds = {}, target }: Suite, judges: ReadonlyMap<string, PreparedJudge>): string[] {
  return assessors.flatMap((assessor) => {
    if (assessor.kind !== 'judge') return [];
    const { problem } = judges.get(assessor.failureMode)!.standing;
    return [
      ...(thresholds[assessor.failureMode] && problem
        ? [`${assessor.failureMode} has a threshold, but judge ${assessor.name} ${problem}`]
        : []),
      ...(assessor.model === target.model ? [`judge ${assessor.name} uses the same model as the target`] : []),
    ];
  });
}

export async function suiteCommand(
  args: string[],
  { runnerFor, agentRunnerFor }: SuiteDependencies,
): Promise<Result<CommandOutcome, string>> {
  const options = parsed(args);
  if (!options.ok) return options;
  const { values, positionals } = options.value;
  const [path] = positionals;
  if (path === undefined || positionals.length > 1) return failure(SUITE_USAGE);
  if (values.report !== undefined && values.report !== 'console') return failure(`--report must be console\n${SUITE_USAGE}`);
  const trials = Number(values.trials ?? '1');
  if (!Number.isInteger(trials) || trials < 1) return failure(`--trials must be a whole number from 1\n${SUITE_USAGE}`);

  const preset = PRESETS.find((each) => each === values.preset);
  if (values.preset !== undefined && !preset) return failure(`--preset must be one of ${PRESETS.join(', ')}\n${SUITE_USAGE}`);
  if (preset === 'release' && trials < RELEASE_MIN_TRIALS) return failure(`release needs at least ${RELEASE_MIN_TRIALS} trials`);
  if (preset === 'release' && values.baseline === undefined) return failure('release needs --baseline <result.json>');
  const gating = Boolean(values.gate) || preset !== undefined;

  const config = await loadConfig(values.config);
  if (!config.ok) return config;
  const loaded = await loadSuite(path);
  if (!loaded.ok) return loaded;
  const { folder, warnings } = loaded.value;
  const skippedInPreMerge = preset === 'pre-merge' ? modesOnlyJudged(loaded.value.suite) : [];
  const suite = preset === 'pre-merge' ? codeAssessorsOnly(loaded.value.suite) : loaded.value.suite;
  const unknown = values.case?.find((id) => !suite.cases.some((each) => each.id === id));
  if (unknown !== undefined) return failure(`no case has the id ${unknown}`);
  const cases = values.case ? suite.cases.filter((each) => values.case!.includes(each.id)) : suite.cases;
  const judges = await prepareJudges(suite, folder);
  if (!judges.ok) return judges;
  const refusals = judgeRefusals(suite, judges.value);
  if (gating && refusals.length) return failure(`cannot gate:\n${refusals.join('\n')}`);

  const baseline = values.baseline === undefined ? undefined : await readBaseline(values.baseline, suite.id);
  if (baseline && !baseline.ok) return baseline;

  const { timeoutMs, maxConcurrency, prices, budgetUsd, resultsDir, maxRetries, agent, cache, cacheDir } = config.value;
  const judgeCache = cache && !values['no-cache'] ? await fileStore(cacheDir) : undefined;
  const prepared = await suite.target.prepare({
    suiteFolder: folder,
    timeoutMs,
    prompts: (name, label) => promptRegistry(config.value.promptDir).load(name, label),
    agentRunner: ({ maxBudgetUsd = agent.maxBudgetUsdPerRun, harness }) =>
      agentRunnerFor({ ...config.value, agent: { maxBudgetUsdPerRun: maxBudgetUsd } }, harness),
  });
  if (!prepared.ok) return prepared;

  const result = await runSuite({
    suite,
    cases,
    prepared: prepared.value,
    trials,
    maxConcurrency,
    prices,
    judges: judges.value,
    ...(judgeCache ? { judgeCache } : {}),
    ...(budgetUsd === undefined ? {} : { budgetUsd }),
    modelRunner: (provider) => retrying(runnerFor(provider, config.value), { retries: maxRetries }),
  });
  const resultPath = join(resultsDir, `${suite.id}-${result.startedAt.replaceAll(':', '-')}.json`);
  await mkdir(resultsDir, { recursive: true });
  await writeFile(resultPath, `${JSON.stringify(result, null, 2)}\n`);
  const recorded = await suiteExperimentLog(config.value.suiteExperimentsFile).add(experimentFrom(result, values.experiment ?? ''));
  if (!recorded.ok) return recorded;

  const thresholds = suite.thresholds ?? {};
  const gates = new Map(result.modes.map((mode) =>
    [mode.id, gateMode(mode, thresholds[mode.id], trials, baseline?.value.get(mode.id), preset === 'release' ? RELEASE_STRICT_DROP : undefined)]));
  const problems = [
    ...[...gates].flatMap(([id, gate]) => (gate.status === 'FAIL' ? [`${id}: ${gate.reason}`] : [])),
    ...(result.skippedForBudget ? ['the run is incomplete'] : []),
  ];
  if (values.markdown !== undefined) {
    await writeFile(values.markdown, markdownReport(result, gates, thresholds, { checked: gating, problems }));
  }
  const output = [
    ...[...warnings, ...refusals].map((warning) => `warning: ${warning}`),
    ...consoleReport(result, gates, thresholds, judges.value),
    `result: ${resultPath}`,
    ...(skippedInPreMerge.length ? [`skipped in pre-merge: ${skippedInPreMerge.join(', ')}`] : []),
    ...(gating
      ? problems.length ? problems.map((problem) => `GATE FAILED: ${problem}`) : ['known failure modes held']
      : []),
  ].join('\n');
  return success({ output, exitCode: gating && problems.length ? EXIT_FAILED_CHECK : EXIT_PASSED });
}

async function readBaseline(path: string, suiteId: string): Promise<Result<Map<string, number>, string>> {
  try {
    const document = baselineSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    if (document.suiteId !== suiteId) return failure(`${path} is from suite ${document.suiteId}, not ${suiteId}`);
    return success(new Map(document.modes.flatMap(({ id, rate }) => (rate === null ? [] : [[id, rate] as const]))));
  } catch (error) {
    return failure(`cannot read baseline ${path}: ${(error as Error).message}`);
  }
}
