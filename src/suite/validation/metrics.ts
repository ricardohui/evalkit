import { resampledInterval, type Interval } from '../bootstrap.ts';
import type { Verdict } from './splits.ts';

export type VerdictPair = { readonly human: Verdict; readonly judge: Verdict | 'error' };
export type Rates = { readonly tpr: number; readonly tnr: number };

// Below this the judge is no better than chance and correcting by it means nothing.
export const MINIMUM_INFORMEDNESS = 0.05;

export const informedness = ({ tpr, tnr }: Rates) => tpr + tnr - 1;

const agreement = (verdicts: readonly VerdictPair[], human: Verdict) => {
  const labelled = verdicts.filter((each) => each.human === human);
  return labelled.filter((each) => each.judge === human).length / labelled.length;
};

export const rates = (verdicts: readonly VerdictPair[]): Rates => ({
  tpr: agreement(verdicts, 'pass'),
  tnr: agreement(verdicts, 'fail'),
});

// Rogan-Gladen.
export const roganGladen = (observed: number, judge: Rates) =>
  Math.min(1, Math.max(0, (observed + judge.tnr - 1) / informedness(judge)));

// A trial the judge could not answer (null) stays not passed after correction.
export function correctedRate(trials: readonly (boolean | null)[], judge: Rates): number {
  const answered = trials.filter((each) => each !== null);
  if (answered.length === 0) return 0;
  return roganGladen(answered.filter(Boolean).length / answered.length, judge) * (answered.length / trials.length);
}

// Resamples the run's cases and the test labels together, so the judge's own error widens the interval.
export function correctedInterval(
  cases: readonly (readonly (boolean | null)[])[],
  test: readonly VerdictPair[],
): Interval {
  return resampledInterval((draw) => {
    const judge = rates(draw(test));
    if (!(informedness(judge) >= MINIMUM_INFORMEDNESS)) return null;
    return correctedRate(draw(cases).flat(), judge);
  });
}
