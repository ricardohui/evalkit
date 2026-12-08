// Pass rates per Failure Mode. Modes are never combined.
import { resampledInterval, type Interval } from './bootstrap.ts';
import type { Threshold } from './define.ts';
import { correctedInterval, correctedRate, type Rates, type VerdictPair } from './validation/metrics.ts';

export type { Interval };

export type Outcome = 'pass' | 'fail' | 'error' | 'not_applicable';

export type Judgement = {
  readonly assessor: string;
  readonly failureMode: string;
  readonly outcome: Outcome;
  readonly reason: string;
};

export type ModeResult = {
  readonly id: string;
  readonly kind: 'code' | 'judge';
  readonly passed: number;
  readonly scored: number;
  readonly errors: number;
  readonly rate: number | null;
  readonly interval: Interval | null;
  // Set when rate and interval are corrected for the judge's measured error.
  readonly observedRate?: number;
};

export type Correction = Rates & { readonly testVerdicts: readonly VerdictPair[] };

// Whole cases are resampled, because trials of one case resemble each other.
export const bootstrapInterval = (cases: readonly (readonly boolean[])[]): Interval =>
  resampledInterval((draw) => {
    const trials = draw(cases).flat();
    return trials.filter(Boolean).length / trials.length;
  });

export function modeResult(
  id: string,
  kind: ModeResult['kind'],
  judgements: readonly (Judgement & { readonly caseId: string })[],
  correction?: Correction,
): ModeResult {
  const mine = judgements.filter((each) => each.failureMode === id && each.outcome !== 'not_applicable');
  const byCase = Map.groupBy(mine, (each) => each.caseId);
  const cases = [...byCase.values()].map((each) => each.map(({ outcome }) => outcome === 'pass'));
  const passed = mine.filter((each) => each.outcome === 'pass').length;
  const result = {
    id,
    kind,
    passed,
    scored: mine.length,
    errors: mine.filter((each) => each.outcome === 'error').length,
    rate: mine.length ? passed / mine.length : null,
    interval: mine.length ? bootstrapInterval(cases) : null,
  };
  if (!correction || !mine.length) return result;
  const answers = [...byCase.values()].map((each) =>
    each.map(({ outcome }) => (outcome === 'error' ? null : outcome === 'pass')));
  return {
    ...result,
    rate: correctedRate(answers.flat(), correction),
    interval: correctedInterval(answers, correction.testVerdicts),
    observedRate: result.rate!,
  };
}

export type ModeGate = { readonly status: 'PASS' | 'FAIL' | 'not gated'; readonly reason?: string };

const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;

export function gateMode(
  mode: ModeResult,
  threshold: Threshold | undefined,
  trials: number,
  baseline: number | undefined,
  // A drop from the baseline of more than this fails, whatever the noise.
  strictDrop?: number,
): ModeGate {
  if (strictDrop !== undefined && baseline !== undefined && mode.rate !== null && mode.rate < baseline - strictDrop) {
    return { status: 'FAIL', reason: `down from ${percent(baseline)} by more than ${strictDrop * 100} points` };
  }
  if (baseline !== undefined && mode.interval && baseline > mode.interval.high) {
    return { status: 'FAIL', reason: `regression from ${percent(baseline)}` };
  }
  const withinNoise = baseline !== undefined && mode.rate !== null && mode.rate < baseline
    ? { reason: `down from ${percent(baseline)}, within noise` }
    : {};
  if (!threshold) return { status: 'not gated', ...withinNoise };
  if (threshold.minTrials !== undefined && trials < threshold.minTrials) {
    return { status: 'FAIL', reason: `needs ${threshold.minTrials} trials, ran ${trials}` };
  }
  if (mode.rate === null) return { status: 'FAIL', reason: 'nothing was scored' };
  if (mode.rate < threshold.minPassRate) return { status: 'FAIL', reason: `below ${percent(threshold.minPassRate)}` };
  return { status: 'PASS', ...withinNoise };
}
