import type { Report } from '../types.ts';

const NET_FLIPS_TO_WIN = 3;

export type SubjectComparison = {
  readonly scorers: readonly { readonly metric: string; readonly a: number | null; readonly b: number | null }[];
  readonly passRate: { readonly a: number; readonly b: number };
  readonly latencyMs: { readonly a: number; readonly b: number };
  readonly flips: readonly { readonly input: string; readonly passes: 'A' | 'B'; readonly outputA: string; readonly outputB: string }[];
  readonly winner?: 'A' | 'B';
  // How often each case passed in each Run, when both were repeated.
  readonly fractions: readonly { readonly input: string; readonly a: string; readonly b: string }[];
};

export function compareSubjects(a: Report, b: Report): SubjectComparison {
  const others = new Map(b.results.map((result) => [result.caseId, result]));
  const flips = a.results.flatMap((result) => {
    const other = others.get(result.caseId);
    if (!other || (result.outcome === 'passed') === (other.outcome === 'passed')) return [];
    const passes: 'A' | 'B' = other.outcome === 'passed' ? 'B' : 'A';
    return [{ input: result.evalCase.input, passes, outputA: result.output ?? '', outputB: other.output ?? '' }];
  });
  const net = flips.filter((flip) => flip.passes === 'B').length - flips.filter((flip) => flip.passes === 'A').length;
  const names = [...new Set([...a.scorers, ...b.scorers].map((scorer) => scorer.name))];
  const averageIn = (report: Report, name: string) => report.scorers.find((scorer) => scorer.name === name)?.average ?? null;
  return {
    scorers: names.map((metric) => ({ metric, a: averageIn(a, metric), b: averageIn(b, metric) })),
    passRate: { a: a.passRate, b: b.passRate },
    latencyMs: { a: a.averageLatencyMs, b: b.averageLatencyMs },
    flips,
    fractions: (a.repeats ?? []).flatMap((first) => {
      const second = b.repeats?.find((each) => each.caseId === first.caseId);
      return second ? [{ input: first.input, a: `${first.passed}/${first.runs}`, b: `${second.passed}/${second.runs}` }] : [];
    }),
    ...(Math.abs(net) >= NET_FLIPS_TO_WIN ? { winner: net > 0 ? ('B' as const) : ('A' as const) } : {}),
  };
}
