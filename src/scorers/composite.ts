import { binaryScore, scorer, type Judged, type Score, type Scorer } from './base.ts';

type ChildScore = { name: string; score: Score };

const scoreChildren = (children: readonly Scorer[], judged: Judged): Promise<ChildScore[]> =>
  Promise.all(
    children.map(async (child) => ({
      name: child.name,
      score: await child.score(judged).catch((error: unknown): Score => ({ kind: 'error', reason: String(error) })),
    })),
  );

const describe = (children: readonly ChildScore[]) =>
  children.map(({ name, score }) => `${name}: ${score.reason}`).join('; ');

const withCallsOf = (children: readonly ChildScore[], score: Score): Score => {
  const modelCalls = children.flatMap((child) => child.score.modelCalls ?? []);
  return modelCalls.length > 0 ? { ...score, modelCalls } : score;
};

const NOTHING_APPLIED: Score = { kind: 'not-applicable', reason: 'no child scorer was applicable' };

function allVerdict(scores: readonly ChildScore[]): Score {
  const broken = scores.filter(({ score }) => score.kind === 'error');
  if (broken.length > 0) return { kind: 'error', reason: describe(broken) };
  const scored = scores.flatMap(({ score }) => (score.kind === 'scored' ? [score] : []));
  if (scored.length === 0) return NOTHING_APPLIED;
  const failed = scores.filter(({ score }) => score.kind === 'scored' && !score.passed);
  if (failed.length > 0) return binaryScore(false, describe(failed));
  const value = scored.reduce((sum, score) => sum + score.value, 0) / scored.length;
  return { kind: 'scored', value, passed: true, reason: 'all passed' };
}

export function allOf(children: readonly Scorer[]): Scorer {
  return scorer(
    `all_of(${children.map((child) => child.name).join(',')})`,
    async (judged) => {
      const scores = await scoreChildren(children, judged);
      return withCallsOf(scores, allVerdict(scores));
    },
    { children: children.map(({ name, config }) => ({ name, config })) },
  );
}

function anyVerdict(scores: readonly ChildScore[]): Score {
  const scored = scores.flatMap(({ score }) => (score.kind === 'scored' ? [score] : []));
  const best = scored.filter((score) => score.passed).sort((a, b) => b.value - a.value)[0];
  if (best) return best;
  const broken = scores.filter(({ score }) => score.kind === 'error');
  if (broken.length > 0) return { kind: 'error', reason: describe(broken) };
  if (scored.length === 0) return NOTHING_APPLIED;
  const value = Math.max(...scored.map((score) => score.value));
  return { kind: 'scored', value, passed: false, reason: 'no scorer passed' };
}

export function anyOf(children: readonly Scorer[]): Scorer {
  return scorer(
    `any_of(${children.map((child) => child.name).join(',')})`,
    async (judged) => {
      const scores = await scoreChildren(children, judged);
      return withCallsOf(scores, anyVerdict(scores));
    },
    { children: children.map(({ name, config }) => ({ name, config })) },
  );
}
