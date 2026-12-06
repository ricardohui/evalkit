import type { CaseResult, Report } from '../types.ts';

export function textReport(report: Report): string {
  const { datasetName, passed, total, passRate, failed, errored } = report;
  return [
    `${datasetName}: ${passed}/${total} passed (${(passRate * 100).toFixed(1)}%), ${failed} failed, ${errored} errored`,
    ...(report.unreliable ? ['UNRELIABLE: more than 5% of cases errored'] : []),
    ...budgetLines(report),
    ...report.stale.map(({ input, missingTools }) => `STALE ${input}: the agent has no ${missingTools.join(', ')}; not scored`),
    ...(report.skippedExpensive ? [`judges skipped on ${report.skippedExpensive} cases that failed the cheap checks`] : []),
    ...cacheLine(report),
    ...report.scorers.map(
      ({ name, average, applicable, notApplicable, errors }) =>
        `  ${name}: ${average === null ? 'n/a' : average.toFixed(2)} (${applicable} scored, ${notApplicable} not applicable, ${errors} errors)`,
    ),
    ...report.categories.map(({ tag, passed, total }) => `  category ${tag}: ${passed}/${total} passed`),
    ...diagnosisLines(report),
    ...costLine(report),
    ...(report.settingsNotApplied.length ? [`not applied by the model runner: ${report.settingsNotApplied.join(', ')}`] : []),
    ...report.results.flatMap(describeProblem),
  ].join('\n');
}

function diagnosisLines({ diagnosis }: Report): string[] {
  if (!diagnosis) return [];
  const { retrieval, generation, both, none } = diagnosis;
  const total = retrieval + generation + both + none;
  const share = (count: number) => `${Math.round((count / total) * 100)}%`;
  return [
    `diagnosis: retrieval ${share(retrieval)}, generation ${share(generation)}, both ${share(both)}, no problem ${share(none)}`,
    ...(retrieval + both ? ['  retrieval: fix chunking, embeddings, search or reranking'] : []),
    ...(generation + both ? ['  generation: fix the prompt, grounding instructions or model'] : []),
  ];
}

function describeProblem(result: CaseResult): string[] {
  if (result.outcome === 'passed') return [];
  if (result.outcome === 'errored') return [`ERROR ${result.evalCase.input}: ${result.error}`];
  const scored = result.scores.filter((score) => score.kind === 'scored');
  const failing = scored.filter((score) => !score.passed);
  // A case can fail on its average alone, with every scorer passing.
  const reasons = (failing.length ? failing : scored).map((score) => `${score.scorer}: ${score.reason}`).join('; ');
  return [`FAIL ${result.evalCase.input}: ${reasons}`];
}

function costLine({ cost, spend }: Report): string[] {
  if (cost.subject.calls + cost.judge.calls === 0) return [];
  const amount = ({ costUsd, callsWithUnknownCost }: Report['cost']['judge']) =>
    `$${costUsd.toFixed(4)}${callsWithUnknownCost ? ` (+${callsWithUnknownCost} of unknown cost)` : ''}`;
  return [
    `cost: subject ${amount(cost.subject)}, judge ${amount(cost.judge)}`,
    ...Object.entries(spend.byModel).map(([model, total]) => `  ${model}: ${total.calls} calls, ${amount(total)}`),
  ];
}

function cacheLine({ cache }: Report): string[] {
  if (!cache || cache.hits + cache.misses === 0) return [];
  const rate = Math.round((cache.hits / (cache.hits + cache.misses)) * 100);
  return [`score cache: ${cache.hits} hits, ${cache.misses} misses (${rate}% hit rate)`];
}

function budgetLines({ budgetUsd, skippedForBudget, overRequestBudget, cost }: Report): string[] {
  const unknown = cost.subject.callsWithUnknownCost + cost.judge.callsWithUnknownCost;
  return [
    ...(skippedForBudget ? [`INCOMPLETE: budget reached, ${skippedForBudget} cases not run`] : []),
    ...(budgetUsd !== undefined && unknown ? [`warning: the budget does not count ${unknown} calls of unknown cost; set prices`] : []),
    ...(overRequestBudget.length ? [`${overRequestBudget.length} cases over the per-request budget`] : []),
  ];
}
