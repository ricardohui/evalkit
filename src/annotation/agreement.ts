import { annotationsOf, type Batch } from './batch.ts';

const PASSING_SCORE = 3;
const PROBLEM_SPREAD = 2;
const GOLD_FLOOR = 0.75;
const TARGETS = { withinOne: 0.8, meanSpread: 1.5, problemShare: 0.1 };

export type Agreement = {
  readonly items: number;
  readonly exact: number;
  readonly withinOne: number;
  readonly meanSpread: number;
  readonly kappa: number | null;
  readonly problemCases: readonly string[];
  readonly missedTargets: readonly string[];
};

type Pair = { readonly names: string; readonly first: number; readonly second: number };

export function agreementOf(batch: Batch): Agreement {
  const multiple = batch.items
    .filter((item) => item.goldScore === undefined)
    .map((item) => ({ item, given: [...annotationsOf(batch, item)].sort((a, b) => a.annotator.localeCompare(b.annotator)) }))
    .filter(({ given }) => given.length >= 2);
  const pairs: Pair[] = multiple.flatMap(({ given }) =>
    given.flatMap((first, index) =>
      given.slice(index + 1).map((second) => ({ names: `${first.annotator}\n${second.annotator}`, first: first.score, second: second.score }))));
  const spreads = multiple.map(({ item, given }) => {
    const scores = given.map((each) => each.score);
    return { id: item.id, spread: Math.max(...scores) - Math.min(...scores) };
  });
  const share = (matches: (pair: Pair) => boolean) => (pairs.length === 0 ? 0 : pairs.filter(matches).length / pairs.length);
  const withinOne = share(({ first, second }) => Math.abs(first - second) <= 1);
  const meanSpread = spreads.length === 0 ? 0 : spreads.reduce((sum, each) => sum + each.spread, 0) / spreads.length;
  const problemCases = spreads.filter((each) => each.spread > PROBLEM_SPREAD).map((each) => each.id);
  const missedTargets = multiple.length === 0 ? [] : [
    ...(withinOne > TARGETS.withinOne ? [] : ['within-one']),
    ...(meanSpread < TARGETS.meanSpread ? [] : ['mean spread']),
    ...(problemCases.length / multiple.length < TARGETS.problemShare ? [] : ['problem cases']),
  ];
  return {
    items: multiple.length,
    exact: share(({ first, second }) => first === second),
    withinOne,
    meanSpread,
    kappa: cohensKappa(pairs),
    problemCases,
    missedTargets,
  };
}

// Kappa compares two fixed people, so use the two who share the most items.
function cohensKappa(pairs: readonly Pair[]): number | null {
  const counts = new Map<string, number>();
  for (const { names } of pairs) counts.set(names, (counts.get(names) ?? 0) + 1);
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const shared = pairs.filter((pair) => pair.names === busiest);
  if (shared.length === 0) return null;
  const rate = (matches: (pair: Pair) => boolean) => shared.filter(matches).length / shared.length;
  const passes = (score: number) => score >= PASSING_SCORE;
  const observed = rate(({ first, second }) => passes(first) === passes(second));
  const firstPasses = rate(({ first }) => passes(first));
  const secondPasses = rate(({ second }) => passes(second));
  const chance = firstPasses * secondPasses + (1 - firstPasses) * (1 - secondPasses);
  return chance === 1 ? null : (observed - chance) / (1 - chance);
}

export function goldCheck(batch: Batch) {
  const gold = new Map(batch.items.flatMap((item) => (item.goldScore === undefined ? [] : [[item.id, item.goldScore] as const])));
  const answers = batch.annotations.filter((each) => gold.has(each.itemId));
  return [...new Set(answers.map((each) => each.annotator))].sort().map((annotator) => {
    const theirs = answers.filter((each) => each.annotator === annotator);
    const agreement = theirs.filter((each) => Math.abs(each.score - gold.get(each.itemId)!) <= 1).length / theirs.length;
    return { annotator, answered: theirs.length, agreement, flagged: agreement < GOLD_FLOOR };
  });
}
