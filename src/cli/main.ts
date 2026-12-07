#!/usr/bin/env node
import type { Harness } from '../agent-runners/agent-runner.ts';
import { bedrockAgent } from '../agent-runners/bedrock-agent.ts';

import { claudeHeadlessAgent } from '../agent-runners/claude-headless-agent.ts';
import { datasetRegistry } from '../datasets/registry.ts';
import { bedrockRunner } from '../model-runners/bedrock.ts';
import { claudeHeadless } from '../model-runners/claude-headless.ts';
import { failure } from '../result.ts';
import { promptRegistry } from '../prompts/registry.ts';
import { COMPARE_RUNS_USAGE, compareRunsCommand } from './compare-runs.ts';
import { PROMPT_USAGE, promptCommand } from './prompt.ts';
import { ANNOTATE_USAGE, annotateCommand } from './annotate.ts';
import { MONITOR_USAGE, monitorCommand } from './monitor.ts';
import { dashboardCommand, EXPERIMENT_USAGE, experimentsCommand, migrateCommand } from './experiments.ts';
import { calibrateCommand, CALIBRATE_USAGE } from './calibrate.ts';
import { loadConfig, type Config, type Provider } from './config.ts';
import { COMPARE_USAGE, compareCommand, DATASET_USAGE, datasetCommand } from './dataset.ts';
import { EXIT_USAGE_ERROR } from './outcome.ts';
import { runCommand, USAGE } from './run.ts';
import { LABEL_USAGE, labelCommand } from './label.ts';
import { labelsCommand, REVIEW_USAGE, reviewCommand } from './review.ts';
import { isSuiteRun, SUITE_USAGE, suiteCommand } from './suite.ts';
import { VALIDATE_JUDGE_USAGE, validateJudgeCommand } from './validate-judge.ts';
import { validateCommand, VALIDATE_USAGE } from './validate.ts';

const runnerFor = (provider: Provider, { timeoutMs, bedrock: { region, endpoint } }: Config) =>
  provider === 'bedrock'
    ? bedrockRunner({ timeoutMs, ...(region ? { region } : {}), ...(endpoint ? { endpoint } : {}) })
    : claudeHeadless({ command: claudeCommand(), timeoutMs });

const claudeCommand = () => process.env['HARNESS_CLAUDE_COMMAND'] ?? 'claude';

const agentRunnerFor = ({ timeoutMs, agent, prices, bedrock: { region, endpoint } }: Config, harness: Harness = 'claude') =>
  harness === 'bedrock'
    ? bedrockAgent({ timeoutMs, maxBudgetUsd: agent.maxBudgetUsdPerRun, prices, ...(region ? { region } : {}), ...(endpoint ? { endpoint } : {}) })
    : claudeHeadlessAgent({ command: claudeCommand(), timeoutMs, maxBudgetUsd: agent.maxBudgetUsdPerRun });

async function dispatch(name: string, args: string[]) {
  const config = await loadConfig();
  // `run --config` may name another file; the default one only decides where the registry lives.
  const registry = datasetRegistry(config.ok ? config.value.registryDir : 'datasets');
  const loadDataset = registry.source;
  const commands: Record<string, () => ReturnType<typeof runCommand>> = {
    run: () => (isSuiteRun(args)
      ? suiteCommand(args, { runnerFor, agentRunnerFor })
      : runCommand(args, { runnerFor, agentRunnerFor, loadDataset })),
    calibrate: () => calibrateCommand(args),
    validate: () => validateCommand(args, loadDataset),
    compare: () => compareCommand(args, loadDataset),
    annotate: () => annotateCommand(args),
    label: () => labelCommand(args),
    review: () => reviewCommand(args),
    labels: () => labelsCommand(args),
    'validate-judge': () => validateJudgeCommand(args, runnerFor),
    monitor: () => monitorCommand(args),
    experiments: () => experimentsCommand(),
    migrate: () => migrateCommand(args),
    dashboard: () => dashboardCommand(args),
    'compare-runs': () => compareRunsCommand(args),
    prompt: async () => (config.ok ? promptCommand(args, promptRegistry(config.value.promptDir)) : config),
    dataset: async () => {
      if (!config.ok) return config;
      return datasetCommand(args, { registry, loadDataset, runner: () => runnerFor(config.value.judgeProvider, config.value) });
    },
  };
  return commands[name]?.() ?? failure([USAGE, SUITE_USAGE, LABEL_USAGE, REVIEW_USAGE, VALIDATE_JUDGE_USAGE, VALIDATE_USAGE, CALIBRATE_USAGE, COMPARE_USAGE, COMPARE_RUNS_USAGE, DATASET_USAGE, PROMPT_USAGE, ANNOTATE_USAGE, MONITOR_USAGE, EXPERIMENT_USAGE].join('\n'));
}

const [name = '', ...args] = process.argv.slice(2);
const outcome = await dispatch(name, args);

if (outcome.ok) {
  console.log(outcome.value.output);
  process.exitCode = outcome.value.exitCode;
} else {
  console.error(outcome.error);
  process.exitCode = EXIT_USAGE_ERROR;
}
