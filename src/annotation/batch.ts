import { sample } from '../datasets/operations.ts';
import type { CaseResult, EvalCase } from '../types.ts';

export type Item = {
  readonly id: string;
  readonly input: string;
  readonly output: string;
  readonly expected?: string;
  readonly automated: readonly { readonly scorer: string; readonly value: number }[];
  readonly goldScore?: number;
};

export type Annotation = {
  readonly itemId: string;
  readonly annotator: string;
  readonly score: number;
  readonly label?: string;
  readonly reasoning?: string;
  readonly at: string;
};

export type Batch = {
  readonly name: string;
  readonly createdAt: string;
  readonly source?: { readonly dataset: string; readonly judgeModel?: string };
  readonly items: readonly Item[];
  readonly annotations: readonly Annotation[];
};

export type GoldQuestion = { readonly input: string; readonly output: string; readonly expected?: string; readonly score: number };

export const STRATEGIES = ['mixed', 'failures', 'disagreement', 'random'] as const;
export type Strategy = (typeof STRATEGIES)[number];

export type Selection = {
  readonly strategy: Strategy;
  readonly size?: number;
  readonly gold?: readonly GoldQuestion[];
  readonly source?: Batch['source'];
};

const LARGEST_BATCH = 50;
const FAILURE_SHARE = 0.7;
const GOLD_SHARE = 0.15;
const DISAGREEMENT_SPREAD = 0.3;
const SCALE_MAXIMUM = 5;
const GOLDEN_AVERAGE = 4;
const GOLDEN_SPREAD = 2;

const shuffled = <T>(items: readonly T[], size = items.length): T[] =>
  // Reuses the seeded dataset sampler so the same report gives the same batch.
  sample({ name: '', cases: items as unknown as EvalCase[] }, size).cases as unknown as T[];

const valuesOf = ({ scores }: CaseResult) => scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []));
const spreadOf = (values: readonly number[]) => (values.length === 0 ? 0 : Math.max(...values) - Math.min(...values));

function chosen(results: readonly CaseResult[], strategy: Strategy, size: number): CaseResult[] {
  const failures = results.filter((result) => result.outcome !== 'passed');
  if (strategy === 'failures') return shuffled(failures, size);
  if (strategy === 'random') return shuffled(results, size);
  if (strategy === 'disagreement') {
    return results
      .filter((result) => spreadOf(valuesOf(result)) >= DISAGREEMENT_SPREAD)
      .sort((a, b) => spreadOf(valuesOf(b)) - spreadOf(valuesOf(a)))
      .slice(0, size);
  }
  const passes = results.filter((result) => result.outcome === 'passed');
  const failureCount = Math.min(failures.length, Math.max(Math.round(size * FAILURE_SHARE), size - passes.length));
  return [...shuffled(failures, failureCount), ...shuffled(passes, size - failureCount)];
}

export function createBatch(name: string, results: readonly CaseResult[], selection: Selection): Batch {
  const { strategy, gold = [], source } = selection;
  const size = Math.min(selection.size ?? LARGEST_BATCH, LARGEST_BATCH);
  const answered = results.filter((result) => result.output !== undefined);
  const available = Math.min(size, answered.length + gold.length);
  const goldCount = Math.min(gold.length, Math.round(available * GOLD_SHARE));
  const fromReport = chosen(answered, strategy, size - goldCount).map((result): Item => ({
    id: result.caseId,
    input: result.evalCase.input,
    output: result.output!,
    ...(result.evalCase.expected === undefined ? {} : { expected: result.evalCase.expected }),
    automated: result.scores.flatMap((score) => (score.kind === 'scored' ? [{ scorer: score.scorer, value: score.value }] : [])),
  }));
  const hidden = shuffled(gold, goldCount).map(({ score, ...question }, index): Item => ({
    id: `q${index}-${fromReport.length}`,
    ...question,
    automated: [],
    goldScore: score,
  }));
  const unique = [...new Map(fromReport.map((item) => [item.id, item])).values()];
  return {
    name,
    createdAt: new Date().toISOString(),
    ...(source ? { source } : {}),
    items: shuffled([...unique, ...hidden]),
    annotations: [],
  };
}

export const pendingFor = ({ items, annotations }: Batch, annotator: string): Item[] => {
  const done = new Set(annotations.filter((each) => each.annotator === annotator).map((each) => each.itemId));
  return items.filter((item) => !done.has(item.id));
};

export const annotationsOf = ({ annotations }: Batch, item: Item) => annotations.filter((each) => each.itemId === item.id);

export const annotatedCount = (batch: Batch) => batch.items.filter((item) => annotationsOf(batch, item).length > 0).length;

export const isComplete = (batch: Batch) => annotatedCount(batch) === batch.items.length;

const average = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const reviewed = (batch: Batch) =>
  batch.items
    .filter((item) => item.goldScore === undefined)
    .map((item) => ({ item, scores: annotationsOf(batch, item).map((each) => each.score) }))
    .filter(({ scores }) => scores.length > 0);

export const calibrationCases = (batch: Batch) =>
  reviewed(batch).flatMap(({ item, scores }) => {
    const judged = item.automated.find((each) => each.scorer === 'judge');
    return judged
      ? [{ caseId: item.id, humanScore: average(scores), judgeScore: Math.max(1, judged.value * SCALE_MAXIMUM) }]
      : [];
  });

export const goldenCandidates = (batch: Batch) =>
  reviewed(batch).flatMap(({ item: { input, expected }, scores }) =>
    expected !== undefined && scores.length >= 2 && average(scores) >= GOLDEN_AVERAGE && spreadOf(scores) <= GOLDEN_SPREAD
      ? [{ input, expected, metadata: { verified: true }, tags: ['from-annotation'] }]
      : []);
