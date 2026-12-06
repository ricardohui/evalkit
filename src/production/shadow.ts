import { qualityWindow } from './alerts.ts';
import type { ProductionSample } from './monitor.ts';

const MINIMUM_SAMPLES = 200;
const DEFAULT_TOLERANCE = 0.05;

export type ShadowDecision = {
  readonly decision: 'promote' | 'rollback' | 'insufficient';
  readonly reasons: readonly string[];
};

const summaryOf = (samples: readonly ProductionSample[]) => qualityWindow(samples, new Date(0), new Date(8.64e15));

export function shadowDecision(
  current: readonly ProductionSample[],
  candidate: readonly ProductionSample[],
  tolerance = DEFAULT_TOLERANCE,
): ShadowDecision {
  const smallest = Math.min(current.length, candidate.length);
  if (smallest < MINIMUM_SAMPLES) {
    return { decision: 'insufficient', reasons: [`${smallest} samples; at least ${MINIMUM_SAMPLES} are needed on each side`] };
  }
  const [before, after] = [summaryOf(current), summaryOf(candidate)];
  const metrics: [string, number, number | undefined][] = [
    ['pass rate', before.passRate, after.passRate],
    ...Object.entries(before.scorers).map(([name, value]): [string, number, number | undefined] => [name, value, after.scorers[name]]),
  ];
  const reasons = metrics.flatMap(([name, was, now]) => {
    if (now === undefined) return [`${name} is no longer scored`];
    return was - now > tolerance ? [`${name} fell from ${was.toFixed(2)} to ${now.toFixed(2)}`] : [];
  });
  return { decision: reasons.length ? 'rollback' : 'promote', reasons };
}
