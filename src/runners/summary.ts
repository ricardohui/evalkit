import type { CaseResult, Diagnosis, Report, ScorerSummary, TagSummary, CostTotal, Usage } from '../types.ts';

const UNRELIABLE_ERROR_SHARE = 0.05;

export const mean = (values: readonly number[]): number | null =>
  values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;

export function reportOn(
  datasetName: string,
  scorerNames: readonly string[],
  results: readonly CaseResult[],
  budget: Pick<Report, 'budgetUsd' | 'skippedForBudget' | 'overRequestBudget' | 'stale'> = { skippedForBudget: 0, overRequestBudget: [], stale: [] },
): Report {
  const count = (outcome: CaseResult['outcome']) => results.filter((result) => result.outcome === outcome).length;
  const total = results.length;
  const passed = count('passed');
  const errored = count('errored');
  return {
    datasetName,
    results,
    total,
    passed,
    failed: count('failed'),
    errored,
    passRate: total === 0 ? 0 : passed / total,
    unreliable: errored > total * UNRELIABLE_ERROR_SHARE,
    scorers: scorerNames.map((name) => summarise(name, results)),
    tags: breakdown(results, (result) => result.evalCase.tags),
    categories: breakdown(results, categoriesOf),
    ...diagnose(results),
    ...budget,
    spend: spendOf(results),
    skippedExpensive: results.filter((result) => result.skippedExpensive).length,
    cost: {
      subject: totalCost(results.flatMap((result) => (result.usage ? [result.usage] : []))),
      judge: totalCost(judgeCalls(results)),
    },
    settingsNotApplied: [...new Set(judgeCalls(results).flatMap((call) => call.settingsNotApplied ?? []))],
    averageLatencyMs: mean(results.map((result) => result.latencyMs)) ?? 0,
  };
}

const RETRIEVAL_SCORERS = new Set(['context_relevance', 'context_recall']);
const GENERATION_SCORERS = new Set(['faithfulness', 'answer_completeness']);

// Only cases scored on both sides can be attributed to one of them.
function diagnose(results: readonly CaseResult[]): { diagnosis?: Diagnosis } {
  const diagnosis = { retrieval: 0, generation: 0, both: 0, none: 0 };
  for (const { scores } of results) {
    const side = (names: Set<string>) =>
      scores.flatMap((score) => (score.kind === 'scored' && names.has(score.scorer) ? [score.passed] : []));
    const retrieval = side(RETRIEVAL_SCORERS);
    const generation = side(GENERATION_SCORERS);
    if (retrieval.length === 0 || generation.length === 0) continue;
    const poorRetrieval = retrieval.includes(false);
    const poorGeneration = generation.includes(false);
    diagnosis[poorRetrieval && poorGeneration ? 'both' : poorRetrieval ? 'retrieval' : poorGeneration ? 'generation' : 'none']++;
  }
  return Object.values(diagnosis).some((count) => count > 0) ? { diagnosis } : {};
}

const judgeCalls = (results: readonly CaseResult[]): Usage[] =>
  results.flatMap((result) => result.scores.flatMap((score) => score.modelCalls ?? []));

function spendOf(results: readonly CaseResult[]): Report['spend'] {
  const scoreCalls = results.flatMap((result) =>
    result.scores.flatMap((score) => (score.modelCalls ?? []).map((call) => ({ scorer: score.scorer, call }))));
  const allCalls = [
    ...results.flatMap((result) => (result.usage ? [result.usage] : [])),
    ...scoreCalls.map(({ call }) => call),
  ];
  const totals = <Item>(items: readonly Item[], keyOf: (item: Item) => string, callOf: (item: Item) => Usage) =>
    Object.fromEntries([...new Set(items.map(keyOf))].map((key) =>
      [key, totalCost(items.filter((item) => keyOf(item) === key).map(callOf))]));
  return {
    byModel: totals(allCalls, (call) => call.model ?? 'unknown model', (call) => call),
    byScorer: totals(scoreCalls, (each) => each.scorer, (each) => each.call),
  };
}

const totalCost = (calls: readonly Usage[]): CostTotal => ({
  calls: calls.length,
  inputTokens: calls.reduce((sum, call) => sum + call.inputTokens, 0),
  outputTokens: calls.reduce((sum, call) => sum + call.outputTokens, 0),
  costUsd: calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0),
  callsWithUnknownCost: calls.filter((call) => call.costUsd === undefined).length,
});

const categoriesOf = ({ evalCase }: CaseResult): string[] => {
  const { category } = evalCase.metadata;
  return typeof category === 'string' ? [category] : [];
};

function breakdown(results: readonly CaseResult[], groupsOf: (result: CaseResult) => readonly string[]): TagSummary[] {
  const groups = [...new Set(results.flatMap(groupsOf))].sort();
  return groups.map((tag) => {
    const members = results.filter((result) => groupsOf(result).includes(tag));
    const passed = members.filter((result) => result.outcome === 'passed').length;
    return { tag, total: members.length, passed, passRate: passed / members.length };
  });
}

function summarise(name: string, results: readonly CaseResult[]): ScorerSummary {
  const scores = results.flatMap((result) => result.scores.filter((score) => score.scorer === name));
  const values = scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []));
  return {
    name,
    average: mean(values),
    applicable: values.length,
    notApplicable: scores.filter((score) => score.kind === 'not-applicable').length,
    errors: scores.filter((score) => score.kind === 'error').length,
  };
}
