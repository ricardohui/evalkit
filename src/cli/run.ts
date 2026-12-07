import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileStore } from '../cache/file-store.ts';
import { varianceOf } from '../ci/variance.ts';
import { experimentLog } from '../experiments/log.ts';
import { promptRegistry } from '../prompts/registry.ts';
import { applyPreset, weakestPasses } from './presets.ts';
import { loadBaseline } from '../ci/baseline.ts';
import { driftWarnings, judgeModelsOf } from '../ci/judge-drift.ts';
import { retrying } from '../model-runners/retrying.ts';
import { LATEST_CALIBRATION } from './calibrate.ts';
import { DEFAULT_MINIMUM_PASS_RATE, gate } from '../ci/gate.ts';
import { compareWithBaseline, type Comparison } from '../ci/regression.ts';
import { markdownReport } from '../reporters/markdown.ts';
import { serialiseCases, type DatasetSource } from '../datasets/loader.ts';
import { validateDataset } from '../datasets/validation.ts';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { textReport } from '../reporters/console.ts';
import { saveReport } from '../reporters/json.ts';
import { failure, success, type Result } from '../result.ts';
import { evaluate } from '../runners/base.ts';
import { checksum } from '../runners/case-id.ts';
import type { Scorer } from '../scorers/base.ts';
import { cached, scoreCache, usesModel } from '../scorers/cached.ts';
import { agentCoreSubjectFrom } from '../subjects/agentcore.ts';
import { moduleSubject } from '../subjects/module.ts';
import { promptSubject } from '../subjects/prompt.ts';
import type { Subject } from '../subjects/subject.ts';
import type { CaseRepeats, RecordedReport, Report } from '../types.ts';
import type { AgentRunner, Harness } from '../agent-runners/agent-runner.ts';
import { codingAgentSubject } from '../subjects/coding-agent.ts';
import { loadConfig, type Config, type Provider } from './config.ts';
import { parseRunArguments, USAGE, type SubjectChoice } from './run-arguments.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';
import type { JudgeBackend } from '../scorers/ask-judge.ts';
import { scorerFrom } from './scorer-options.ts';

export { USAGE };

const RELEASE_TOLERANCE = 0.02;
const PROMPT_REFERENCE = 'prompt:';
const DEFAULT_CLAUDE_JUDGE = 'claude-sonnet-5-5';
const MARKDOWN_FILE = 'eval_report.md';

export type RunDependencies = {
  readonly runnerFor: (provider: Provider, config: Config) => ModelRunner;
  readonly agentRunnerFor: (config: Config, harness?: Harness) => AgentRunner;
  readonly loadDataset: DatasetSource;
};

export async function runCommand(
  args: string[],
  { runnerFor, agentRunnerFor, loadDataset }: RunDependencies,
): Promise<Result<CommandOutcome, string>> {
  const parsed = parseRunArguments(args);
  if (!parsed.ok) return parsed;
  const { datasetPath, subjectChoice, scorerSpecifications, configPath, gating, markdown, tiered, noCache, preset, repeat, experiment } = parsed.value;

  const loadedConfig = await loadConfig(configPath);
  if (!loadedConfig.ok) return loadedConfig;
  const config = success(
    preset === 'release'
      ? { ...loadedConfig.value, regressionTolerance: RELEASE_TOLERANCE }
      : loadedConfig.value,
  );
  const dataset = await loadDataset(datasetPath);
  if (!dataset.ok) return dataset;
  const invalid = validateDataset(dataset.value).find((issue) => issue.severity === 'error');
  if (invalid) return failure(`${datasetPath}: ${invalid.message}`);
  const runner = (provider: Provider) =>
    retrying(runnerFor(provider, config.value), { retries: config.value.maxRetries });
  const { judgeProvider } = config.value;
  const judgeModel = config.value.judgeModel ?? (judgeProvider === 'claude' ? DEFAULT_CLAUDE_JUDGE : undefined);
  if (judgeModel === undefined) return failure(`set judgeModel in the config: it has no default for ${judgeProvider}`);
  const built = await buildScorers(scorerSpecifications, { runner: runner(judgeProvider), model: judgeModel });
  if (!built.ok) return built;
  const preselected = await applyPreset(preset, built.value, {
    backend: { runner: runner(judgeProvider), model: judgeModel },
    releaseModels: config.value.releaseJudgeModels,
  });
  if (!preselected.ok) return preselected;
  const cache = config.value.cache && !noCache && repeat === 1 ? scoreCache(await fileStore(config.value.cacheDir)) : undefined;
  const scorers = preselected.value.scorers.map((scorer) =>
    cache && usesModel(scorer) ? cached(scorer, cache, judgeProvider) : scorer);
  const prompted = await withRegisteredPrompt(subjectChoice, config.value.promptDir);
  if (!prompted.ok) return prompted;
  const subject = await buildSubject(prompted.value.choice, { runner, agentRunnerFor, config: config.value });
  if (!subject.ok) return subject;

  const baseline = gating.golden !== undefined && !gating.saveGolden ? await loadBaseline(gating.golden) : undefined;
  if (baseline && !baseline.ok) return baseline;

  const startedAt = new Date().toISOString();
  const { passThreshold, maxConcurrency, resultsDir, prices, budgetUsd, requestBudgetUsd } = config.value;
  const evaluation = {
    dataset: dataset.value,
    subject: subject.value,
    scorers,
    tiered,
    passThreshold,
    maxConcurrency,
    prices,
    ...(budgetUsd === undefined ? {} : { budgetUsd }),
    ...(requestBudgetUsd === undefined ? {} : { requestBudgetUsd }),
  };
  const evaluated = await evaluate(evaluation);
  const repeats = [evaluated];
  let spent = knownSpend(evaluated);
  while (repeats.length < repeat && (budgetUsd === undefined || spent < budgetUsd)) {
    const next = await evaluate({ ...evaluation, ...(budgetUsd === undefined ? {} : { budgetUsd: budgetUsd - spent }) });
    spent += knownSpend(next);
    repeats.push(next);
  }
  const report: RecordedReport = {
    ...evaluated,
    ...(repeat > 1 ? { repeats: caseRepeats(repeats) } : {}),
    ...(cache ? { cache: cache.statistics() } : {}),
    run: {
      startedAt,
      datasetChecksum: checksum(serialiseCases(dataset.value.cases)),
      ...(dataset.value.version === undefined ? {} : { datasetVersion: dataset.value.version }),
      subject: JSON.stringify(prompted.value.choice),
      ...(prompted.value.promptVersion ? { promptVersion: prompted.value.promptVersion } : {}),
      passThreshold,
      scorers: scorers.map(({ name, required, config }) => ({ name, required, config })),
    },
  };
  const reportPath = join(resultsDir, `${dataset.value.name}-${startedAt.replaceAll(':', '-')}.json`);
  await saveReport(report, reportPath);

  let comparison: Comparison | undefined;
  if (baseline) {
    const { regressionTolerance } = config.value;
    const compared = compareWithBaseline(report, baseline.value, regressionTolerance, preselected.value.leftOut);
    if (!compared.ok) return compared;
    comparison = compared.value;
  }
  if (experiment) {
    const recorded = await experimentLog(config.value.experimentsFile).add({
      id: `${startedAt}-${report.run.datasetChecksum}`,
      ...experiment,
      at: startedAt,
      model: 'model' in subjectChoice ? subjectChoice.model : subjectChoice.specification,
      ...(report.run.promptVersion ? { promptVersion: report.run.promptVersion } : {}),
      datasetName: report.datasetName,
      datasetChecksum: report.run.datasetChecksum,
      passRate: report.passRate,
      scorers: Object.fromEntries(report.scorers.map(({ name, average }) => [name, average])),
      regressed: comparison?.regressed ?? false,
    });
    if (!recorded.ok) return recorded;
  }
  const warnings = await judgeWarnings(report, subjectChoice, baseline?.value, config.value.goldenDir);
  const lines = [
    textReport(report),
    ...preselected.value.notes,
    ...(preset === 'release' ? weakestPasses(report) : []),
    ...(repeat > 1 ? varianceLines(repeats) : []),
    ...(report.repeats ?? []).map(({ passed, runs, input }) => `${passed}/${runs} passed: ${input}`),
    ...(repeats.length < repeat ? [`stopped after ${repeats.length} of ${repeat} runs: the budget is spent`] : []),
    ...warnings.map((warning) => `warning: ${warning}`),
    `report: ${reportPath}`,
  ];
  if (markdown) {
    const { scenarios, dimensions } = config.value;
    await writeFile(MARKDOWN_FILE, `${markdownReport(report, comparison, { scenarios, dimensions })}\n`);
    lines.push(`markdown report: ${MARKDOWN_FILE}`);
  }

  if (gating.golden !== undefined && gating.saveGolden) {
    if (report.unreliable || report.skippedForBudget) {
      return failure(`${lines.join('\n')}\nrefusing to save an unreliable or incomplete run as the baseline`);
    }
    await saveReport(report, gating.golden);
    return success({ output: [...lines, `baseline saved: ${gating.golden}`].join('\n'), exitCode: EXIT_PASSED });
  }

  const isGated = baseline !== undefined || gating.minimumPassRate !== undefined || preset !== undefined;
  const problems = isGated
    ? gate(report, {
        minimumPassRate: gating.minimumPassRate ?? DEFAULT_MINIMUM_PASS_RATE,
        ...(comparison ? { comparison } : {}),
      })
    : [];
  return success({
    output: [...lines, ...problems.map((problem) => `GATE FAILED: ${problem}`)].join('\n'),
    exitCode: problems.length === 0 ? EXIT_PASSED : EXIT_FAILED_CHECK,
  });
}

async function withRegisteredPrompt(
  choice: SubjectChoice,
  promptDir: string,
): Promise<Result<{ choice: SubjectChoice; promptVersion?: string }, string>> {
  if (choice.kind !== 'prompt' || !choice.systemPrompt?.startsWith(PROMPT_REFERENCE)) return success({ choice });
  const [name = '', label] = choice.systemPrompt.slice(PROMPT_REFERENCE.length).split('@');
  const version = await promptRegistry(promptDir).load(name, label);
  return version.ok
    ? success({ choice: { ...choice, systemPrompt: version.value.text }, promptVersion: `${name}@${version.value.label}` })
    : version;
}

const knownSpend = ({ cost }: Report): number => cost.subject.costUsd + cost.judge.costUsd;

const caseRepeats = (runs: readonly Report[]): CaseRepeats[] =>
  runs[0]!.results.map(({ caseId, evalCase }) => {
    const outcomes = runs.flatMap((run) => run.results.filter((result) => result.caseId === caseId));
    const passed = outcomes.filter((result) => result.outcome === 'passed').length;
    return { caseId, input: evalCase.input, passed, runs: outcomes.length };
  });

function varianceLines(runs: readonly Report[]): string[] {
  const { suggestedTolerance, flaky } = varianceOf(runs);
  return [
    `${runs.length} runs: suggested tolerance ${suggestedTolerance.toFixed(2)} (the report is the first run)`,
    ...(flaky.length ? flaky.map((input) => `FLAKY ${input}`) : ['no case flipped']),
  ];
}

async function judgeWarnings(
  report: RecordedReport,
  subject: SubjectChoice,
  baseline: RecordedReport | undefined,
  goldenDir: string,
): Promise<string[]> {
  const judges = judgeModelsOf(report.run.scorers);
  const calibrated = await readFile(join(goldenDir, LATEST_CALIBRATION), 'utf8')
    .then((text) => [String(JSON.parse(text).judgeModel)])
    .catch(() => []);
  return [
    ...(subject.kind === 'prompt' && judges.includes(subject.model)
      ? [`the judge model ${subject.model} is also the subject model`]
      : []),
    ...driftWarnings(judges, judgeModelsOf(baseline?.run.scorers ?? []), 'the baseline'),
    ...driftWarnings(judges, calibrated, 'the latest calibration'),
  ];
}

async function buildSubject(
  choice: SubjectChoice,
  { runner, agentRunnerFor, config }: {
    runner: (provider: Provider) => ModelRunner;
    agentRunnerFor: RunDependencies['agentRunnerFor'];
    config: Config;
  },
): Promise<Result<Subject, string>> {
  const { timeoutMs } = config;
  if (choice.kind === 'agent') {
    const { model, skill } = choice;
    return success(codingAgentSubject(agentRunnerFor(config), { model, ...(skill === undefined ? {} : { skill }) }));
  }
  if (choice.kind === 'module') return moduleSubject(choice.specification);
  if (choice.kind === 'agentcore') return agentCoreSubjectFrom(choice.specification, { timeoutMs });
  const { kind, provider, ...prompt } = choice;
  return success(promptSubject(runner(provider), prompt));
}

async function buildScorers(specifications: readonly string[], judgeBackend: JudgeBackend): Promise<Result<Scorer[], string>> {
  const scorers: Scorer[] = [];
  for (const specification of specifications) {
    const built = await scorerFrom(specification, judgeBackend);
    if (!built.ok) return built;
    if (scorers.some((scorer) => scorer.name === built.value.name)) {
      return failure(`scorer ${built.value.name} is listed twice`);
    }
    scorers.push(built.value);
  }
  return success(scorers);
}
