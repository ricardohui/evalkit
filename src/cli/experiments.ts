import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { percent } from '../percent.ts';
import { dashboardHtml } from '../dashboard/html.ts';
import { suiteExperimentLog, type SuiteExperiment } from '../experiments/suite-log.ts';
import { fileProductionStore } from '../production/store.ts';
import { failure, success, type Result } from '../result.ts';
import { loadConfig } from './config.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const EXPERIMENT_USAGE = [
  'usage: evalkit experiments',
  '       evalkit dashboard [--out <file.html>] [--weeks <n>]',
].join('\n');

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

const suiteLine = ({ at, suiteId, description, dataset, target, modes, costUsd }: SuiteExperiment) =>
  [
    at,
    suiteId,
    ...(description ? [description] : []),
    [target.label, target.model, target.prompt && `prompt ${target.prompt}`, dataset && `dataset ${dataset}`].filter(Boolean).join(' '),
    modes.map(({ id, rate, passed, scored }) => `${id} ${rate === null ? 'n/a' : percent(rate)} (${passed}/${scored})`).join(', '),
    `$${costUsd.toFixed(4)}`,
  ].join('  ');

export async function experimentsCommand(): Promise<Result<CommandOutcome, string>> {
  const config = await loadConfig();
  if (!config.ok) return config;
  const suiteRuns = await suiteExperimentLog(config.value.suiteExperimentsFile).history();
  if (!suiteRuns.ok) return suiteRuns;
  if (suiteRuns.value.length === 0) return done('no experiments yet; every suite run is logged, add a description with run --experiment <description>');
  return done(suiteRuns.value.map(suiteLine).join('\n'));
}

export async function dashboardCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  let options;
  try {
    options = parseArgs({ args, options: { out: { type: 'string' }, weeks: { type: 'string' } } }).values;
  } catch (error) {
    return failure(`${(error as Error).message}\n${EXPERIMENT_USAGE}`);
  }
  const weeks = Number(options.weeks ?? '4');
  if (!(weeks > 0)) return failure(EXPERIMENT_USAGE);
  const config = await loadConfig();
  if (!config.ok) return config;
  const store = fileProductionStore(config.value.productionDir);
  const production = { windows: await store.windows(), alerts: await store.alerts(), samples: await store.samples() };
  const suiteRuns = await suiteExperimentLog(config.value.suiteExperimentsFile).history();
  if (!suiteRuns.ok) return suiteRuns;
  const target = options.out ?? 'dashboard.html';
  await writeFile(target, dashboardHtml(production, { now: new Date(), weeks }, suiteRuns.value));
  return done(`wrote ${target} from ${suiteRuns.value.length} suite runs and ${production.windows.length} production windows`);
}
