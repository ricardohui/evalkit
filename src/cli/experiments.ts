import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { loadBaseline } from '../ci/baseline.ts';
import { percent } from '../ci/gate.ts';
import { dashboardHtml } from '../dashboard/html.ts';
import { bestExperiment, experimentLog } from '../experiments/log.ts';
import { migrationCheck } from '../experiments/migration.ts';
import { fileProductionStore } from '../production/store.ts';
import { failure, success, type Result } from '../result.ts';
import type { RecordedReport } from '../types.ts';
import { loadConfig } from './config.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const EXPERIMENT_USAGE = [
  'usage: evalkit experiments',
  '       evalkit migrate <oldReport.json> <newReport.json>',
  '       evalkit dashboard [--out <file.html>] [--weeks <n>]',
].join('\n');

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

export async function experimentsCommand(): Promise<Result<CommandOutcome, string>> {
  const config = await loadConfig();
  if (!config.ok) return config;
  const history = await experimentLog(config.value.experimentsFile).history();
  if (!history.ok) return history;
  if (history.value.length === 0) return done('no experiments yet; add one with run --experiment <description>');
  const line = (each: (typeof history.value)[number]) =>
    `${each.at}  ${percent(each.passRate)}  ${each.datasetName}  ${each.model}${each.promptVersion ? ` ${each.promptVersion}` : ''}${each.regressed ? '  REGRESSED' : ''}  ${each.description}${each.notes ? ` (${each.notes})` : ''}`;
  const versions = new Map(history.value.map((each) => [each.datasetChecksum, each.datasetName]));
  const best = [...versions].map(([checksum, name]) => `best on ${name}: ${line(bestExperiment(history.value, checksum)!)}`);
  return done([...history.value.map(line), ...best].join('\n'));
}

export async function migrateCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const [first, second] = args;
  if (first === undefined || second === undefined) return failure(EXPERIMENT_USAGE);
  const config = await loadConfig();
  if (!config.ok) return config;
  const old = await loadBaseline(first);
  if (!old.ok) return old;
  const next = await loadBaseline(second);
  if (!next.ok) return next;
  if (old.value.run.datasetChecksum !== next.value.run.datasetChecksum) {
    return failure('the two reports were made from different datasets or versions');
  }
  const check = migrationCheck(old.value, next.value, config.value.regressionTolerance);
  const output = [
    check.safe ? 'safe to migrate' : 'NOT safe to migrate',
    ...check.reasons,
    ...check.regressed.map((input) => `regressed: ${input}`),
    ...check.improved.map((input) => `improved: ${input}`),
    `latency: ${check.latencyMs.old.toFixed(0)} ms to ${check.latencyMs.next.toFixed(0)} ms`,
    `subject cost: $${check.subjectCostUsd.old.toFixed(4)} to $${check.subjectCostUsd.next.toFixed(4)}${check.unknownCostCalls ? ` (${check.unknownCostCalls} calls of unknown cost not counted)` : ''}`,
  ].join('\n');
  return success({ output, exitCode: check.safe ? EXIT_PASSED : EXIT_FAILED_CHECK });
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
  const { resultsDir, productionDir } = config.value;
  const names = await readdir(resultsDir).catch(() => []);
  const loaded = await Promise.all(names.filter((name) => name.endsWith('.json')).map((name) => loadBaseline(join(resultsDir, name))));
  const reports: RecordedReport[] = loaded.flatMap((each) => (each.ok && each.value.run.startedAt ? [each.value] : []));
  const store = fileProductionStore(productionDir);
  const production = { windows: await store.windows(), alerts: await store.alerts(), samples: await store.samples() };
  const target = options.out ?? 'dashboard.html';
  await writeFile(target, dashboardHtml(reports, production, { now: new Date(), weeks }));
  const skipped = loaded.length - reports.length;
  return done(`wrote ${target} from ${reports.length} reports${skipped ? ` (${skipped} files were not reports)` : ''}`);
}
