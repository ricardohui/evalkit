import { qualityWindow } from './alerts.ts';
import type { ProductionSample } from './monitor.ts';

const MINIMUM_SAMPLES = 200;
const DEFAULT_TOLERANCE = 0.05;

export type ShadowDecision = {
  readonly decision: 'promote' | 'rollback' | 'insufficient';
  readonly reasons: readonly string[];
};

const summaryOf = (samples: readonly ProductionSample[]) => qualityWindow(samples, new Date(0), new Date(8.64e15));

// The candidate must hold every failure mode the current version was scored on.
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
  const reasons = Object.entries(before.modes).flatMap(([mode, was]) => {
    const now = after.modes[mode];
    if (now === undefined) return [`${mode} is no longer scored`];
    return was.rate - now.rate > tolerance ? [`${mode} fell from ${was.rate.toFixed(2)} to ${now.rate.toFixed(2)}`] : [];
  });
  return { decision: reasons.length ? 'rollback' : 'promote', reasons };
}
