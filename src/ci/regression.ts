import { failure, success, type Result } from '../result.ts';
import { verdict } from '../runners/base.ts';
import type { CaseResult, RecordedReport } from '../types.ts';

const FLOATING_POINT_SLACK = 1e-9;

export type MetricDelta = {
  readonly metric: string;
  readonly baseline: number;
  readonly current: number;
  readonly delta: number;
};

export type Comparison = {
  readonly regressed: boolean;
  readonly deltas: readonly MetricDelta[];
  readonly missingScorers: readonly string[];
  readonly droppedMetrics: readonly string[];
  readonly newFailures: readonly string[];
  readonly newPasses: readonly string[];
};

export function compareWithBaseline(
  current: RecordedReport,
  recorded: RecordedReport,
  tolerance: number,
  leftOut: readonly string[] = [],
): Result<Comparison, string> {
  const baseline = leftOut.length === 0 ? recorded : withoutScorers(recorded, leftOut);
  if (current.datasetName !== baseline.datasetName || current.run.datasetChecksum !== baseline.run.datasetChecksum) {
    return failure(
      `the baseline was made from a different dataset or version (${baseline.datasetName} ${baseline.run.datasetChecksum}, now ${current.datasetName} ${current.run.datasetChecksum}); save a new baseline`,
    );
  }

  const averages = new Map(current.scorers.map((scorer) => [scorer.name, scorer.average]));
  const comparable = baseline.scorers.flatMap(({ name, average }) => (average === null ? [] : [{ name, average }]));
  const missingScorers = comparable.filter(({ name }) => averages.get(name) == null).map(({ name }) => name);
  const deltas = [
    deltaOf('pass_rate', baseline.passRate, current.passRate),
    ...comparable.flatMap(({ name, average }) => {
      const now = averages.get(name);
      return now == null ? [] : [deltaOf(name, average, now)];
    }),
  ];

  const before = outcomesByCase(baseline.results);
  const newFailures: string[] = [];
  const newPasses: string[] = [];
  for (const [key, { result, passed }] of outcomesByCase(current.results)) {
    const was = before.get(key)?.passed;
    if (was === true && !passed) newFailures.push(result.evalCase.input);
    if (was === false && passed) newPasses.push(result.evalCase.input);
  }

  const droppedMetrics = deltas.flatMap(({ metric, delta }) => (delta < -tolerance - FLOATING_POINT_SLACK ? [metric] : []));
  const regressed = droppedMetrics.length > 0 || newFailures.length > 0 || missingScorers.length > 0;
  return success({ regressed, deltas, missingScorers, droppedMetrics, newFailures, newPasses });
}

// Scorers skipped on purpose are not missing. The Baseline's case verdicts are worked out
// again from the remaining scores, so both Runs are judged alike.
function withoutScorers(report: RecordedReport, leftOut: readonly string[]): RecordedReport {
  const kept = ({ name }: { name: string }) => !leftOut.includes(name);
  const results = report.results.map((result): CaseResult => {
    // Cases with no scores at all failed or errored before any scorer ran.
    if (result.scores.length === 0) return result;
    const scores = result.scores.filter((score) => !leftOut.includes(score.scorer));
    return { ...result, scores, output: result.output ?? '', ...verdict(scores, report.run.scorers, report.run.passThreshold) };
  });
  const passed = results.filter((result) => result.outcome === 'passed').length;
  return {
    ...report,
    results,
    passRate: results.length === 0 ? 0 : passed / results.length,
    scorers: report.scorers.filter(kept),
  };
}

const deltaOf = (metric: string, baseline: number, current: number): MetricDelta => ({
  metric,
  baseline,
  current,
  delta: current - baseline,
});

function outcomesByCase(results: readonly CaseResult[]) {
  const seen = new Map<string, number>();
  return new Map(
    results.map((result) => {
      const occurrence = seen.get(result.caseId) ?? 0;
      seen.set(result.caseId, occurrence + 1);
      return [`${result.caseId}#${occurrence}`, { result, passed: result.outcome === 'passed' }];
    }),
  );
}
