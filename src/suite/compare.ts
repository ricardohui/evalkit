// Two results of one suite side by side: which Failure Modes moved by more than the noise, and which cases changed.
import { resampledInterval, type Interval } from './bootstrap.ts';
import type { Outcome } from './aggregate.ts';

export type RunToCompare = {
  readonly suiteId: string;
  readonly trials: readonly {
    readonly caseId: string;
    readonly judgements: readonly { readonly failureMode: string; readonly outcome: Outcome }[];
  }[];
};

export type Verdict = 'better' | 'worse' | 'no clear difference' | 'not in both runs';
type Fraction = { readonly passed: number; readonly of: number };

export type ModeComparison = {
  readonly id: string;
  readonly a: number | null;
  readonly b: number | null;
  readonly difference: number | null;
  readonly interval: Interval | null;
  readonly verdict: Verdict;
};

export type CaseFlip = { readonly caseId: string; readonly failureMode: string; readonly a: Fraction; readonly b: Fraction };

type CasesOfMode = Map<string, boolean[]>;

function casesByMode(run: RunToCompare): Map<string, CasesOfMode> {
  const modes = new Map<string, CasesOfMode>();
  for (const { caseId, judgements } of run.trials) {
    for (const { failureMode, outcome } of judgements) {
      if (outcome === 'not_applicable') continue;
      const cases = modes.get(failureMode) ?? new Map<string, boolean[]>();
      cases.set(caseId, [...(cases.get(caseId) ?? []), outcome === 'pass']);
      modes.set(failureMode, cases);
    }
  }
  return modes;
}

const rateOf = (cases: readonly (readonly boolean[])[]): number => {
  const trials = cases.flat();
  return trials.filter(Boolean).length / trials.length;
};

const fractionOf = (passes: readonly boolean[]): Fraction => ({ passed: passes.filter(Boolean).length, of: passes.length });
const sameFraction = (a: Fraction, b: Fraction) => a.passed * b.of === b.passed * a.of;

function compareMode(id: string, a: CasesOfMode | undefined, b: CasesOfMode | undefined): ModeComparison {
  if (!a || !b) return { id, a: a ? rateOf([...a.values()]) : null, b: b ? rateOf([...b.values()]) : null, difference: null, interval: null, verdict: 'not in both runs' };
  const casesA = [...a.values()];
  const casesB = [...b.values()];
  const difference = rateOf(casesB) - rateOf(casesA);
  const interval = resampledInterval((draw) => rateOf(draw(casesB)) - rateOf(draw(casesA)));
  const verdict = interval.low > 0 ? 'better' : interval.high < 0 ? 'worse' : 'no clear difference';
  return { id, a: rateOf(casesA), b: rateOf(casesB), difference, interval, verdict };
}

export function compareSuiteRuns(a: RunToCompare, b: RunToCompare): { modes: ModeComparison[]; flips: CaseFlip[] } {
  const inA = casesByMode(a);
  const inB = casesByMode(b);
  const ids = [...new Set([...inA.keys(), ...inB.keys()])].sort();
  const flips = ids.flatMap((failureMode) => {
    const casesA = inA.get(failureMode);
    const casesB = inB.get(failureMode);
    if (!casesA || !casesB) return [];
    return [...casesA.keys()].filter((caseId) => casesB.has(caseId)).flatMap((caseId) => {
      const fractions = { a: fractionOf(casesA.get(caseId)!), b: fractionOf(casesB.get(caseId)!) };
      return sameFraction(fractions.a, fractions.b) ? [] : [{ caseId, failureMode, ...fractions }];
    });
  });
  flips.sort((x, y) => x.caseId.localeCompare(y.caseId) || x.failureMode.localeCompare(y.failureMode));
  return { modes: ids.map((id) => compareMode(id, inA.get(id), inB.get(id))), flips };
}
