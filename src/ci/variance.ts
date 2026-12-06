import type { Report } from '../types.ts';

export type Variance = { readonly suggestedTolerance: number; readonly flaky: readonly string[] };

const spread = (values: readonly number[]) => (values.length === 0 ? 0 : Math.max(...values) - Math.min(...values));

export function varianceOf(runs: readonly Report[]): Variance {
  const first = runs[0]!;
  const metrics = [
    runs.map((run) => run.passRate),
    ...first.scorers.map(({ name }) =>
      runs.flatMap((run) => run.scorers.flatMap((each) => (each.name === name && each.average !== null ? [each.average] : [])))),
  ];
  const flaky = first.results.flatMap((result, index) => {
    const outcomes = new Set(runs.map((run) => run.results[index]?.outcome === 'passed'));
    return outcomes.size > 1 ? [result.evalCase.input] : [];
  });
  return { suggestedTolerance: Math.max(...metrics.map(spread)), flaky };
}
