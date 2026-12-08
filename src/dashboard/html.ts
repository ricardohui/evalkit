import { percent } from '../percent.ts';
import type { Alert, QualityWindow } from '../production/alerts.ts';
import type { ProductionSample } from '../production/monitor.ts';
import type { SuiteExperiment } from '../experiments/suite-log.ts';
import { escaped, table } from './parts.ts';
import { suiteSection } from './suites.ts';

const WEEK_MS = 7 * 86_400_000;
const WEAKEST_PER_WINDOW = 5;

export type ProductionHistory = {
  readonly windows: readonly QualityWindow[];
  readonly alerts: readonly Alert[];
  readonly samples: readonly ProductionSample[];
};

function productionSection({ windows, alerts, samples }: ProductionHistory): string {
  if (windows.length === 0 && alerts.length === 0) return '';
  const failedModes = (sample: ProductionSample) => [...new Set(sample.verdicts.filter((verdict) => verdict.outcome !== 'pass').map((verdict) => verdict.failureMode))];
  const weakest = (window: QualityWindow) =>
    samples
      .filter((sample) => sample.at > window.from && sample.at <= window.to)
      .map((sample) => ({ sample, failed: failedModes(sample) }))
      .filter(({ failed }) => failed.length > 0)
      .sort((a, b) => b.failed.length - a.failed.length)
      .slice(0, WEAKEST_PER_WINDOW);
  return `<h2>Production</h2><h3>Quality windows</h3>
${table(['Until', 'Samples', 'Failure modes'], windows.map((window) => [
    window.to,
    window.count,
    Object.entries(window.modes).map(([id, mode]) => `${id} ${percent(mode.rate)} (${mode.passed}/${mode.scored})`).join(', '),
  ]))}
<h3>Alerts</h3>
${table(['At', 'Level', 'Failure mode', 'Message', 'Outcome'], alerts.map((alert) => [alert.at, alert.level, alert.failureMode, alert.message, alert.outcome ?? 'open']))}
<h3>Weakest samples</h3>
${windows.map((window) => `<h4>Window until ${escaped(window.to)}</h4>${table(['Request', 'Failed', 'Input'], weakest(window).map(({ sample, failed }) => [sample.requestId, failed.join(', '), sample.input]))}`).join('\n')}`;
}

export function dashboardHtml(
  production: ProductionHistory,
  { now, weeks }: { now: Date; weeks: number },
  suiteRuns: readonly SuiteExperiment[] = [],
): string {
  const since = now.getTime() - weeks * WEEK_MS;
  const recent = (at: string) => Date.parse(at) >= since;
  const shownRuns = suiteRuns.filter((each) => recent(each.at));
  const shown = {
    windows: production.windows.filter((window) => recent(window.to)),
    alerts: production.alerts.filter((alert) => recent(alert.at)),
    samples: production.samples,
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Eval dashboard</title>
<style>body{font:14px system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}.bad{color:#b00020;font-weight:bold}</style>
</head><body>
<h1>Eval dashboard</h1><p>Past ${weeks} weeks, generated ${escaped(now.toISOString())}</p>
${shownRuns.length ? suiteSection(shownRuns) : '<p>No runs in this period.</p>'}
${productionSection(shown)}
</body></html>
`;
}
