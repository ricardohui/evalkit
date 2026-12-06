import type { ProductionSample } from './monitor.ts';

const HOUR_MS = 3_600_000;
const SHORT_HOURS = 4;
const LONG_HOURS = 24;
const LOWEST_LISTED = 5;

export const DEFAULT_ALERT_SETTINGS = { minimumSamples: 20, passRateThreshold: 0.8 };
export type AlertSettings = typeof DEFAULT_ALERT_SETTINGS;

export type QualityWindow = {
  readonly from: string;
  readonly to: string;
  readonly count: number;
  readonly passRate: number;
  readonly scorers: Readonly<Record<string, number>>;
};

export type Alert = {
  readonly id: string;
  readonly level: 'warning' | 'critical';
  readonly at: string;
  readonly message: string;
  readonly outcome?: 'real' | 'transient' | 'false-alarm';
};

const within = (samples: readonly ProductionSample[], from: Date, to: Date) =>
  samples.filter((sample) => Date.parse(sample.at) > from.getTime() && Date.parse(sample.at) <= to.getTime());

export function qualityWindow(samples: readonly ProductionSample[], from: Date, to: Date): QualityWindow {
  const members = within(samples, from, to);
  const values: Record<string, number[]> = {};
  for (const score of members.flatMap((sample) => sample.scores)) {
    if (score.kind === 'scored') (values[score.scorer] ??= []).push(score.value);
  }
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    count: members.length,
    passRate: members.length === 0 ? 0 : members.filter((sample) => sample.outcome === 'passed').length / members.length,
    scorers: Object.fromEntries(
      Object.entries(values).map(([name, each]) => [name, each.reduce((sum, value) => sum + value, 0) / each.length])),
  };
}

export function checkAlerts(
  samples: readonly ProductionSample[],
  now: Date,
  history: readonly QualityWindow[],
  settings: AlertSettings = DEFAULT_ALERT_SETTINGS,
): { day: QualityWindow; recent: QualityWindow; alerts: Alert[] } {
  const back = (hours: number) => new Date(now.getTime() - hours * HOUR_MS);
  const day = qualityWindow(samples, back(LONG_HOURS), now);
  const recent = qualityWindow(samples, back(SHORT_HOURS), now);
  const breaches = (window: QualityWindow) =>
    window.count >= settings.minimumSamples && window.passRate < settings.passRateThreshold;
  // "Consecutive" means the latest recorded window that ended before this one began.
  const previous = history.filter((window) => Date.parse(window.to) <= Date.parse(day.from)).at(-1);
  const adjacent = previous && Date.parse(day.from) - Date.parse(previous.to) < LONG_HOURS * HOUR_MS;
  const alert = (level: Alert['level'], hours: number, window: QualityWindow): Alert => ({
    id: `${level}-${window.to}`,
    level,
    at: now.toISOString(),
    message: `pass rate ${(window.passRate * 100).toFixed(1)}% over the last ${hours} h (${window.count} samples) is below ${(settings.passRateThreshold * 100).toFixed(0)}%`,
  });
  const alerts: Alert[] = [];
  if (breaches(day) && adjacent && breaches(previous)) alerts.push(alert('critical', LONG_HOURS, day));
  if (breaches(recent) && !breaches(day)) alerts.push(alert('warning', SHORT_HOURS, recent));
  return { day, recent, alerts };
}

const meanValue = (sample: ProductionSample) => {
  const values = sample.scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []));
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
};

const characteristics = (samples: readonly ProductionSample[]) => ({
  count: samples.length,
  averageInputLength: samples.reduce((sum, sample) => sum + sample.input.length, 0) / Math.max(1, samples.length),
  questionShare: samples.filter((sample) => sample.input.includes('?')).length / Math.max(1, samples.length),
});

export const investigate = (current: readonly ProductionSample[], baseline: readonly ProductionSample[]) => ({
  lowest: [...current].sort((a, b) => meanValue(a) - meanValue(b)).slice(0, LOWEST_LISTED),
  current: characteristics(current),
  baseline: characteristics(baseline),
});
