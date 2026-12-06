import type { Judged, Scorer } from '../scorers/base.ts';
import type { Trajectory } from '../subjects/trajectory.ts';
import { usesModel } from '../scorers/cached.ts';
import type { Subject } from '../subjects/subject.ts';
import type { CaseResult, Dataset, EvalCase, NamedScore, Report, Usage } from '../types.ts';
import { caseIdOf } from './case-id.ts';
import { knownCost, priced, type PriceTable } from './pricing.ts';
import { mean, reportOn } from './summary.ts';

export type Evaluation = {
  readonly dataset: Dataset;
  readonly subject: Subject;
  readonly scorers: readonly Scorer[];
  readonly passThreshold: number;
  readonly maxConcurrency?: number;
  readonly prices?: PriceTable;
  readonly budgetUsd?: number;
  readonly requestBudgetUsd?: number;
  readonly tiered?: boolean;
};

const DEFAULT_MAX_CONCURRENCY = 5;
const CHEAP_TIER_FLOOR = 0.3;

export async function evaluate(evaluation: Evaluation): Promise<Report> {
  const { dataset, scorers, maxConcurrency = DEFAULT_MAX_CONCURRENCY, prices = {}, budgetUsd, requestBudgetUsd } = evaluation;
  let spent = 0;
  const attempted = await mapConcurrently(dataset.cases, maxConcurrency, async (evalCase) => {
    if (budgetUsd !== undefined && spent >= budgetUsd) return undefined;
    const result = withPrices(await evaluateCase(evalCase, evaluation), prices);
    spent += knownCost(callsOf(result));
    return result;
  });
  const ran = attempted.filter((result) => result !== undefined);
  const results = ran.filter((result) => !result.missingTools);
  return reportOn(dataset.name, scorers.map((scorer) => scorer.name), results, {
    skippedForBudget: attempted.length - ran.length,
    stale: ran.flatMap((result) => (result.missingTools ? [{ input: result.evalCase.input, missingTools: result.missingTools }] : [])),
    ...(budgetUsd === undefined ? {} : { budgetUsd }),
    overRequestBudget: results.flatMap((result) =>
      requestBudgetUsd !== undefined && (result.usage?.costUsd ?? 0) > requestBudgetUsd ? [result.caseId] : []),
  });
}

const callsOf = (result: CaseResult): Usage[] => [
  ...(result.usage ? [result.usage] : []),
  ...result.scores.flatMap((score) => score.modelCalls ?? []),
];

const withPrices = (result: CaseResult, prices: PriceTable): CaseResult => ({
  ...result,
  ...(result.usage ? { usage: priced(result.usage, prices) } : {}),
  scores: result.scores.map((score) =>
    score.modelCalls ? { ...score, modelCalls: score.modelCalls.map((call) => priced(call, prices)) } : score),
});

async function mapConcurrently<Item, Mapped>(
  items: readonly Item[],
  limit: number,
  map: (item: Item) => Promise<Mapped>,
): Promise<Mapped[]> {
  const mapped = new Array<Mapped>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      mapped[index] = await map(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return mapped;
}

async function evaluateCase(evalCase: EvalCase, { subject, scorers, passThreshold, tiered }: Evaluation): Promise<CaseResult> {
  const caseId = caseIdOf(evalCase);
  const startedAt = performance.now();
  const { input, earlierTurns } = evalCase;
  if (earlierTurns && !subject.supportsTurns) {
    const error = 'this case has several turns, which the subject cannot hold';
    return { caseId, evalCase, latencyMs: 0, scores: [], outcome: 'errored', error };
  }
  const response = await subject
    .respond(input, earlierTurns, evalCase.metadata)
    .catch((error: unknown) => ({ ok: false as const, error: { detail: String(error) } }));
  const latencyMs = (response.ok ? response.value.latencyMs : undefined) ?? performance.now() - startedAt;
  if (!response.ok) {
    return { caseId, evalCase, latencyMs, scores: [], outcome: 'errored', error: response.error.detail };
  }

  const { output, usage, trajectory, files, skillLoaded } = response.value;
  const workspace = { ...(files ? { files } : {}), ...(skillLoaded === undefined ? {} : { skillLoaded }) };
  const contexts = response.value.contexts ?? contextsOf(evalCase);
  const missingTools = missingToolsOf(evalCase, trajectory);
  if (missingTools.length > 0) {
    return { caseId, evalCase, latencyMs, scores: [], output, missingTools, ...(usage ? { usage } : {}), outcome: 'failed' };
  }
  const judged: Judged = { input: conversationOf(evalCase), output, expected: evalCase.expected, metadata: evalCase.metadata,
    ...(trajectory ? { trajectory } : {}),
    ...(contexts ? { contexts } : {}),
    ...workspace,
  };
  const { scores, skippedExpensive } = tiered ? await applyInTiers(scorers, judged) : await applyAll(scorers, judged);
  return {
    caseId,
    evalCase,
    latencyMs,
    scores,
    output,
    ...(usage ? { usage } : {}),
    ...(trajectory ? { trajectory } : {}),
    ...workspace,
    ...(skippedExpensive ? { skippedExpensive, ...failedCheapTier(scores) } : verdict(scores, scorers, passThreshold)),
  };
}

const conversationOf = ({ input, earlierTurns }: EvalCase): string =>
  earlierTurns
    ? ['Earlier user messages, already answered:', ...earlierTurns.map((turn) => `- ${turn}`), 'The message to answer now:', input].join('\n')
    : input;

// Only an agent that declares its tools can make a case stale.
function missingToolsOf({ metadata }: EvalCase, trajectory: Trajectory | undefined): string[] {
  const available = trajectory?.availableTools;
  const expected = metadata['expected_tools'];
  if (!available || !Array.isArray(expected)) return [];
  return expected.filter((tool): tool is string => typeof tool === 'string' && !available.includes(tool));
}

function contextsOf({ metadata }: EvalCase): readonly string[] | undefined {
  const stored = metadata['retrieved_contexts'];
  return Array.isArray(stored) && stored.every((each) => typeof each === 'string') ? stored : undefined;
}

type Applied = { readonly scores: NamedScore[]; readonly skippedExpensive: boolean };

const applyAll = async (scorers: readonly Scorer[], judged: Judged): Promise<Applied> => ({
  scores: await Promise.all(scorers.map((scorer) => applyScorer(scorer, judged))),
  skippedExpensive: false,
});

async function applyInTiers(scorers: readonly Scorer[], judged: Judged): Promise<Applied> {
  const cheap = (await applyAll(scorers.filter((scorer) => !usesModel(scorer)), judged)).scores;
  const average = mean(cheap.flatMap((score) => (score.kind === 'scored' ? [score.value] : [])));
  const skip = average !== null && average < CHEAP_TIER_FLOOR && scorers.some(usesModel);
  const reason = `skipped: the cheap scorers averaged ${average?.toFixed(2)}`;
  const scores = await Promise.all(
    scorers.map(async (scorer): Promise<NamedScore> => {
      if (!usesModel(scorer)) return cheap.find((score) => score.scorer === scorer.name)!;
      return skip ? { scorer: scorer.name, kind: 'not-applicable', reason } : applyScorer(scorer, judged);
    }),
  );
  return { scores, skippedExpensive: skip };
}

function failedCheapTier(scores: readonly NamedScore[]): { outcome: 'failed' } | { outcome: 'errored'; error: string } {
  const broken = scores.find((score) => score.kind === 'error');
  return broken ? { outcome: 'errored', error: `${broken.scorer}: ${broken.reason}` } : { outcome: 'failed' };
}

async function applyScorer(scorer: Scorer, judged: Judged): Promise<NamedScore> {
  try {
    return { scorer: scorer.name, ...(await scorer.score(judged)) };
  } catch (error) {
    return { scorer: scorer.name, kind: 'error', reason: String(error) };
  }
}

export function verdict(
  scores: readonly NamedScore[],
  scorers: readonly Pick<Scorer, 'name' | 'required'>[],
  passThreshold: number,
): { outcome: 'passed' | 'failed' } | { outcome: 'errored'; error: string } {
  const broken = scores.find((score) => score.kind === 'error');
  if (broken) return { outcome: 'errored', error: `${broken.scorer}: ${broken.reason}` };

  const average = mean(scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : [])));
  if (average === null) return { outcome: 'errored', error: 'no scorer was applicable' };

  const requiredFailed = scores.some(
    (score) =>
      score.kind === 'scored' &&
      !score.passed &&
      scorers.some((scorer) => scorer.required && scorer.name === score.scorer),
  );
  return { outcome: average >= passThreshold && !requiredFailed ? 'passed' : 'failed' };
}
