import type { Report } from '../types.ts';

const FLOATING_POINT_SLACK = 1e-9;

export function migrationCheck(old: Report, next: Report, tolerance: number) {
  const nextScorers = new Map(next.scorers.map((scorer) => [scorer.name, scorer.average]));
  const metrics: [string, number, number | null][] = [
    ['pass rate', old.passRate, next.passRate],
    ...old.scorers.flatMap(({ name, average }): [string, number, number | null][] =>
      average === null ? [] : [[name, average, nextScorers.get(name) ?? null]]),
  ];
  const reasons = [
    ...(next.unreliable ? ['the new run is unreliable'] : []),
    ...(next.skippedForBudget ? ['the new run is incomplete'] : []),
    ...metrics.flatMap(([name, was, now]) => {
      if (now === null) return [`${name} is no longer scored`];
      return was - now > tolerance + FLOATING_POINT_SLACK ? [`${name} fell from ${was.toFixed(2)} to ${now.toFixed(2)}`] : [];
    }),
  ];
  const passedBefore = new Map(old.results.map((result) => [result.caseId, result.outcome === 'passed']));
  const moved = (nowPasses: boolean) =>
    next.results
      .filter((result) => passedBefore.get(result.caseId) === !nowPasses && (result.outcome === 'passed') === nowPasses)
      .map((result) => result.evalCase.input);
  const costOf = ({ cost }: Report) => cost.subject.costUsd;
  return {
    safe: reasons.length === 0,
    reasons,
    regressed: moved(false),
    improved: moved(true),
    latencyMs: { old: old.averageLatencyMs, next: next.averageLatencyMs },
    subjectCostUsd: { old: costOf(old), next: costOf(next) },
    unknownCostCalls: old.cost.subject.callsWithUnknownCost + next.cost.subject.callsWithUnknownCost,
  };
}
