import { checkAlerts, investigate, type Alert, type ModeWindow } from '../production/alerts.ts';
import { loadSuite } from '../suite/load.ts';
import { fileProductionStore } from '../production/store.ts';
import { failure, success, type Result } from '../result.ts';
import { loadConfig } from './config.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const MONITOR_USAGE = [
  'usage: evalkit monitor check <file.eval.ts>',
  '       evalkit monitor outcome <alertId> real|transient|false-alarm',
].join('\n');

const OUTCOMES = ['real', 'transient', 'false-alarm'] as const;
const PREVIEW = 80;

export async function monitorCommand(args: string[], now = new Date()): Promise<Result<CommandOutcome, string>> {
  const config = await loadConfig();
  if (!config.ok) return config;
  const { productionDir, retentionDays, alerting } = config.value;
  const store = fileProductionStore(productionDir, { retentionDays });
  const [action, alertId, outcomeText] = args;
  const suitePath = action === 'check' ? alertId : undefined;

  if (action === 'outcome') {
    const outcome = OUTCOMES.find((each) => each === outcomeText);
    const alerts = await store.alerts();
    if (!outcome || !alerts.some((alert) => alert.id === alertId)) return failure(`unknown alert or outcome\n${MONITOR_USAGE}`);
    await store.saveAlerts(alerts.map((alert) => (alert.id === alertId ? { ...alert, outcome } : alert)));
    return success({ output: `recorded ${outcome} for ${alertId}`, exitCode: EXIT_PASSED });
  }
  if (action !== 'check' || suitePath === undefined) return failure(MONITOR_USAGE);
  const loaded = await loadSuite(suitePath);
  if (!loaded.ok) return loaded;
  const thresholds = Object.fromEntries(Object.entries(loaded.value.suite.thresholds ?? {}).map(([id, each]) => [id, each.minPassRate]));

  await store.removeOlderThan(retentionDays, now);
  const samples = await store.samples();
  const history = await store.windows();
  const { day, recent, alerts } = checkAlerts(samples, now, history, { ...alerting, thresholds });
  await store.saveWindows([...history, day]);
  const logged = await store.alerts();
  const fresh = alerts.filter((alert) => !logged.some((each) => each.id === alert.id));
  await store.saveAlerts([...logged, ...fresh]);

  const rates = (modes: Readonly<Record<string, ModeWindow>>) =>
    Object.entries(modes).map(([id, { rate, passed, scored }]) => `${id} ${(rate * 100).toFixed(1)}% (${passed}/${scored})`).join(', ');
  const critical = alerts.some((alert) => alert.level === 'critical');
  const investigation = (alert: Alert): string[] => {
    if (alert.level !== 'critical') return [];
    const isCurrent = (at: string) => at > day.from && at <= day.to;
    const found = investigate(
      samples.filter((sample) => isCurrent(sample.at)),
      samples.filter((sample) => sample.at <= day.from),
      alert.failureMode,
    );
    return [
      `  inputs: ${found.current.averageInputLength.toFixed(0)} characters on average (before ${found.baseline.averageInputLength.toFixed(0)}), ${(found.current.questionShare * 100).toFixed(0)}% questions (before ${(found.baseline.questionShare * 100).toFixed(0)}%)`,
      ...found.lowest.map((sample) => `  weakest ${sample.requestId}: ${sample.input.slice(0, PREVIEW)}`),
    ];
  };
  const output = [
    `last 24 h: ${day.count} samples${day.count ? `: ${rates(day.modes)}` : ''}`,
    `last 4 h: ${recent.count} samples${recent.count ? `: ${rates(recent.modes)}` : ''}`,
    ...(day.count < alerting.minimumSamples ? [`fewer than ${alerting.minimumSamples} samples: too few to alert on the day`] : []),
    ...alerts.flatMap((alert) => [`${alert.level.toUpperCase()} ${alert.id}: ${alert.message}`, ...investigation(alert)]),
    ...(alerts.length ? [] : ['no alerts']),
  ].join('\n');
  return success({ output, exitCode: critical ? EXIT_FAILED_CHECK : EXIT_PASSED });
}
