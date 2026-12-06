import type { Report } from '../types.ts';
import type { Comparison } from './regression.ts';

export const DEFAULT_MINIMUM_PASS_RATE = 0.8;

export const percent = (share: number) => `${(share * 100).toFixed(1)}%`;

function causesOf({ missingScorers, droppedMetrics, newFailures }: Comparison): string {
  const failures = newFailures.length;
  return [
    ...(missingScorers.length ? [`not scored this time: ${missingScorers.join(', ')}`] : []),
    ...(droppedMetrics.length ? [`fell: ${droppedMetrics.join(', ')}`] : []),
    ...(failures ? [`${failures} ${failures === 1 ? 'case' : 'cases'} newly failing`] : []),
  ].join('; ');
}

export function gate(
  report: Report,
  { minimumPassRate, comparison }: { minimumPassRate: number; comparison?: Comparison },
): string[] {
  return [
    ...(report.unreliable ? ['run is unreliable: too many cases errored'] : []),
    ...(report.skippedForBudget ? ['run is incomplete: the budget stopped it'] : []),
    ...(report.passRate < minimumPassRate
      ? [`pass rate ${percent(report.passRate)} is below ${percent(minimumPassRate)}`]
      : []),
    ...(comparison?.regressed ? [`regression against the baseline: ${causesOf(comparison)}`] : []),
  ];
}
