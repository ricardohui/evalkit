import type { ProductionSample } from './monitor.ts';

const HOUR_MS = 3_600_000;
const SHORT_HOURS = 4;
const LONG_HOURS = 24;
const LOWEST_LISTED = 5;

export type AlertSettings = {
  readonly minimumSamples: number;
  // The bar for a failure mode that has none of its own.
  readonly passRateThreshold: number;
  // By failure mode id, usually the suite's minPassRate.
  readonly thresholds?: Readonly<Record<string, number>>;
};

export const DEFAULT_ALERT_SETTINGS: AlertSettings = { minimumSamples: 20, passRateThreshold: 0.8 };

export type ModeWindow = { readonly passed: number; readonly scored: number; readonly rate: number };

export type QualityWindow = {
  readonly from: string;
  readonly to: string;
  readonly count: number;
  readonly modes: Readonly<Record<string, ModeWindow>>;
};

export type Alert = {
  readonly id: string;
  readonly level: 'warning' | 'critical';
  readonly failureMode: string;
  readonly at: string;
  readonly message: string;
  readonly outcome?: 'real' | 'transient' | 'false-alarm';
};

const within = (samples: readonly ProductionSample[], from: Date, to: Date) =>
  samples.filter((sample) => Date.parse(sample.at) > from.getTime() && Date.parse(sample.at) <= to.getTime());

export function qualityWindow(samples: readonly ProductionSample[], from: Date, to: Date): QualityWindow {
  const members = within(samples, from, to);
  const verdicts = Map.groupBy(members.flatMap((sample) => sample.verdicts), (verdict) => verdict.failureMode);
  return {
    from: from.toISOString(),
    to: to.toISOString(),
    count: members.length,
    modes: Object.fromEntries([...verdicts].map(([id, each]) => {
      const passed = each.filter((verdict) => verdict.outcome === 'pass').length;
      return [id, { passed, scored: each.length, rate: passed / each.length }];
    })),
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
  const barOf = (mode: string) => settings.thresholds?.[mode] ?? settings.passRateThreshold;
  const breaches = (window: QualityWindow | undefined, mode: string) => {
    const found = window?.modes[mode];
    return found !== undefined && found.scored >= settings.minimumSamples && found.rate < barOf(mode);
  };
  // "Consecutive" means the latest recorded window that ended before this one began.
  const previous = history.filter((window) => Date.parse(window.to) <= Date.parse(day.from)).at(-1);
  const adjacent = previous && Date.parse(day.from) - Date.parse(previous.to) < LONG_HOURS * HOUR_MS;
  const alert = (level: Alert['level'], hours: number, window: QualityWindow, mode: string): Alert => {
    const found = window.modes[mode]!;
    return {
      id: `${level}-${mode}-${window.to}`,
      level,
      failureMode: mode,
      at: now.toISOString(),
      message: `${mode}: pass rate ${(found.rate * 100).toFixed(1)}% over the last ${hours} h (${found.scored} samples) is below ${(barOf(mode) * 100).toFixed(0)}%`,
    };
  };
  const alerts: Alert[] = [];
  for (const mode of Object.keys(day.modes)) {
    if (breaches(day, mode) && adjacent && breaches(previous, mode)) alerts.push(alert('critical', LONG_HOURS, day, mode));
  }
  for (const mode of Object.keys(recent.modes)) {
    if (breaches(recent, mode) && !breaches(day, mode)) alerts.push(alert('warning', SHORT_HOURS, recent, mode));
  }
  return { day, recent, alerts };
}

const characteristics = (samples: readonly ProductionSample[]) => ({
  count: samples.length,
  averageInputLength: samples.reduce((sum, sample) => sum + sample.input.length, 0) / Math.max(1, samples.length),
  questionShare: samples.filter((sample) => sample.input.includes('?')).length / Math.max(1, samples.length),
});

const failed = (sample: ProductionSample, mode: string) =>
  sample.verdicts.some((verdict) => verdict.failureMode === mode && verdict.outcome !== 'pass');

export const investigate = (current: readonly ProductionSample[], baseline: readonly ProductionSample[], failureMode: string) => ({
  lowest: current.filter((sample) => failed(sample, failureMode)).slice(0, LOWEST_LISTED),
  current: characteristics(current),
  baseline: characteristics(baseline),
});
