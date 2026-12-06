import { percent } from '../ci/gate.ts';
import type { Alert, QualityWindow } from '../production/alerts.ts';
import type { ProductionSample } from '../production/monitor.ts';
import type { RecordedReport } from '../types.ts';

const WEEK_MS = 7 * 86_400_000;
const FAILURES_LISTED = 20;
const WEAKEST_PER_WINDOW = 5;
const CHART = { width: 600, height: 120, margin: 8 };

export type ProductionHistory = {
  readonly windows: readonly QualityWindow[];
  readonly alerts: readonly Alert[];
  readonly samples: readonly ProductionSample[];
};

const escaped = (value: unknown) =>
  String(value).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const table = (headings: readonly string[], rows: readonly (readonly unknown[])[]) =>
  rows.length === 0
    ? '<p>None.</p>'
    : `<table><tr>${headings.map((each) => `<th>${escaped(each)}</th>`).join('')}</tr>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escaped(cell)}</td>`).join('')}</tr>`)
        .join('')}</table>`;

function trend(rates: readonly number[]): string {
  const { width, height, margin } = CHART;
  const x = (index: number) => margin + (rates.length === 1 ? 0 : (index * (width - 2 * margin)) / (rates.length - 1));
  const y = (rate: number) => height - margin - rate * (height - 2 * margin);
  const points = rates.map((rate, index) => `${x(index).toFixed(1)},${y(rate).toFixed(1)}`);
  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" role="img" aria-label="Pass rate trend, 0 to 100%">
<polyline fill="none" stroke="currentColor" stroke-width="2" points="${points.join(' ')}"/>
${points.map((point, index) => `<circle cx="${point.split(',')[0]}" cy="${point.split(',')[1]}" r="3"><title>${percent(rates[index]!)}</title></circle>`).join('')}
</svg>`;
}

function datasetSection(name: string, runs: readonly RecordedReport[]): string {
  const latest = runs.at(-1)!;
  const previous = runs.at(-2);
  const comparable = previous && previous.run.datasetChecksum === latest.run.datasetChecksum;
  const regressed = comparable && latest.passRate < previous.passRate;
  const failures = latest.results.filter((result) => result.outcome !== 'passed').slice(0, FAILURES_LISTED);
  return `<h2>${escaped(name)}</h2>
<p><strong>${percent(latest.passRate)}</strong> pass rate, ${latest.passed}/${latest.total} passed, ${latest.errored} errored (${escaped(latest.run.startedAt)})</p>
${regressed ? `<p class="bad">Possible regression: down from ${percent(previous.passRate)}</p>` : ''}
<h3>Pass rate trend</h3>${trend(runs.map((run) => run.passRate))}
${table(['Run', 'Pass rate', 'Errored'], runs.map((run) => [run.run.startedAt, percent(run.passRate), run.errored]))}
<h3>Scorers</h3>
${table(['Scorer', 'Average', 'Previous', 'Errors'], latest.scorers.map(({ name, average, errors }) => [
    name,
    average?.toFixed(2) ?? 'n/a',
    previous?.scorers.find((each) => each.name === name)?.average?.toFixed(2) ?? 'n/a',
    errors,
  ]))}
<h3>Failed cases</h3>
${table(['Input', 'Output', 'Why'], failures.map((result) => [
    result.evalCase.input,
    result.output ?? '',
    result.outcome === 'errored' ? result.error : result.scores.map((score) => `${score.scorer}: ${score.reason}`).join('; '),
  ]))}`;
}

function productionSection({ windows, alerts, samples }: ProductionHistory): string {
  if (windows.length === 0 && alerts.length === 0) return '';
  const weakest = (window: QualityWindow) =>
    samples
      .filter((sample) => sample.at > window.from && sample.at <= window.to)
      .map((sample) => {
        const values = sample.scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []));
        return { sample, value: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0 };
      })
      .sort((a, b) => a.value - b.value)
      .slice(0, WEAKEST_PER_WINDOW);
  return `<h2>Production</h2><h3>Quality windows</h3>
${table(['Until', 'Samples', 'Pass rate', 'Scorers'], windows.map((window) => [
    window.to,
    window.count,
    percent(window.passRate),
    Object.entries(window.scorers).map(([name, value]) => `${name} ${value.toFixed(2)}`).join(', '),
  ]))}
<h3>Alerts</h3>
${table(['At', 'Level', 'Message', 'Outcome'], alerts.map((alert) => [alert.at, alert.level, alert.message, alert.outcome ?? 'open']))}
<h3>Weakest samples</h3>
${windows.map((window) => `<h4>Window until ${escaped(window.to)}</h4>${table(['Request', 'Score', 'Input'], weakest(window).map(({ sample, value }) => [sample.requestId, value.toFixed(2), sample.input]))}`).join('')}`;
}

export function dashboardHtml(
  reports: readonly RecordedReport[],
  production: ProductionHistory,
  { now, weeks }: { now: Date; weeks: number },
): string {
  const since = now.getTime() - weeks * WEEK_MS;
  const recent = (at: string) => Date.parse(at) >= since;
  const runs = reports.filter((report) => recent(report.run.startedAt)).sort((a, b) => a.run.startedAt.localeCompare(b.run.startedAt));
  const names = [...new Set(runs.map((run) => run.datasetName))].sort();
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
${names.length ? names.map((name) => datasetSection(name, runs.filter((run) => run.datasetName === name))).join('\n') : '<p>No runs in this period.</p>'}
${productionSection(shown)}
</body></html>
`;
}
