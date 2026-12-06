import { z } from 'zod';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { askJudge } from './ask-judge.ts';
import { scorer, type Score, type Scorer } from './base.ts';

const SCALE_MAXIMUM = 5;
const DEFAULT_PASS_SCORE = 3.5;
const DEFAULT_SCALE = '1=terrible, 2=poor, 3=acceptable, 4=good, 5=excellent';
const LENGTH_RATIO_ALLOWED = 2;
const PENALTY_PER_HUNDRED_CHARS = 0.01;
const LARGEST_PENALTY = 0.2;
const REVIEW_SPREAD = 0.4;
const FLOATING_POINT_SLACK = 1e-9;

export const rubricSchema = z.strictObject({
  criteria: z
    .array(
      z.strictObject({
        name: z.string().min(1),
        description: z.string().min(1),
        weight: z.number().positive().default(1),
        scale: z.string().default(DEFAULT_SCALE),
      }),
    )
    .min(1),
  passScore: z.number().min(1).max(SCALE_MAXIMUM).default(DEFAULT_PASS_SCORE),
  instructions: z.string().optional(),
});

export type Rubric = z.infer<typeof rubricSchema>;

const criterion = (name: string, weight: number, description: string) => ({ name, weight, description, scale: DEFAULT_SCALE });

export const DEFAULT_RUBRIC: Rubric = {
  passScore: DEFAULT_PASS_SCORE,
  criteria: [
    criterion('Correctness', 0.4, 'Is the response factually correct and accurate?'),
    criterion('Completeness', 0.3, 'Does the response fully address the question or task?'),
    criterion('Clarity', 0.2, 'Is the response clear, well-structured, and easy to understand?'),
    criterion('Conciseness', 0.1, 'Is the response appropriately concise without unnecessary verbosity?'),
  ],
};

export type JudgeOptions = {
  readonly runner: ModelRunner;
  readonly model: string;
  readonly rubric?: Rubric;
  readonly name?: string;
};

export function llmJudge({ runner, model, rubric = DEFAULT_RUBRIC, name = 'judge' }: JudgeOptions): Scorer {
  return scorer(
    name,
    ({ input, output, expected }) =>
      askJudge(
        { runner, model },
        {
          instructions: instructionsFor(rubric),
          data: { input, output, expected },
          replyShape: verdictSchema,
          toScore: (verdict) => weigh(verdict, rubric),
        },
      ),
    { model, rubric },
  );
}

function instructionsFor({ criteria, instructions }: Rubric): string[] {
  return [
    instructions ?? 'You grade the output of an AI system.',
    'Score every criterion from 1 to 5:',
    ...criteria.map((each) => `- ${each.name}: ${each.description} (${each.scale})`),
    'Reply with JSON only: {"scores":{"<criterion name>":{"score":<1-5>,"reasoning":"<why>"}}}',
  ];
}

const verdictSchema = z.object({
  scores: z.record(z.string(), z.object({ score: z.number().min(1).max(SCALE_MAXIMUM), reasoning: z.string().min(1) })),
});

function weigh({ scores }: z.infer<typeof verdictSchema>, { criteria, passScore }: Rubric): Score {
  let total = 0;
  let weights = 0;
  const reasons: string[] = [];
  for (const { name, weight } of criteria) {
    const given = Object.hasOwn(scores, name) ? scores[name] : undefined;
    if (!given) return { kind: 'error', reason: `judge reply has no score for "${name}"` };
    total += given.score * weight;
    weights += weight;
    reasons.push(`${name} ${given.score}: ${given.reasoning}`);
  }
  const weighted = Math.min(SCALE_MAXIMUM, total / weights);
  return {
    kind: 'scored',
    value: weighted / SCALE_MAXIMUM,
    passed: weighted >= passScore - FLOATING_POINT_SLACK,
    reason: reasons.join('; '),
  };
}

export function lengthNormalised(judge: Scorer): Scorer {
  const passValue = ((judge.config['rubric'] as Rubric | undefined)?.passScore ?? DEFAULT_PASS_SCORE) / SCALE_MAXIMUM;
  return scorer(
    judge.name,
    async (judged) => {
      const score = await judge.score(judged);
      const { output, expected } = judged;
      if (score.kind !== 'scored' || !expected || output.length <= LENGTH_RATIO_ALLOWED * expected.length) return score;
      const excess = output.length - LENGTH_RATIO_ALLOWED * expected.length;
      const penalty = Math.min((excess / 100) * PENALTY_PER_HUNDRED_CHARS, LARGEST_PENALTY);
      const value = Math.max(0, score.value - penalty);
      return {
        ...score,
        value,
        passed: value >= passValue - FLOATING_POINT_SLACK,
        reason: `${score.reason}; length penalty ${penalty.toFixed(2)}`,
      };
    },
    { ...judge.config, lengthPenalty: true },
  );
}

export function consensusJudge(judges: readonly Scorer[], name = 'judge'): Scorer {
  const passValue = ((judges[0]?.config['rubric'] as Rubric | undefined)?.passScore ?? DEFAULT_PASS_SCORE) / SCALE_MAXIMUM;
  return scorer(
    name,
    async (judged) => {
      const scores = await Promise.all(judges.map((judge) => judge.score(judged)));
      const modelCalls = scores.flatMap((score) => score.modelCalls ?? []);
      const values = scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : [])).sort((a, b) => a - b);
      const failures = scores.flatMap((score) => (score.kind === 'error' ? [score.reason] : []));
      if (values.length < 2) {
        return { kind: 'error', reason: `fewer than two judges succeeded: ${failures.join('; ')}`, modelCalls };
      }
      const middle = Math.floor(values.length / 2);
      const median = values.length % 2 === 1 ? values[middle]! : (values[middle - 1]! + values[middle]!) / 2;
      const spread = values.at(-1)! - values[0]!;
      const reason = [
        `scores ${values.map((value) => value.toFixed(2)).join(', ')}`,
        `spread ${spread.toFixed(2)}${spread >= REVIEW_SPREAD - FLOATING_POINT_SLACK ? ': needs human review' : ''}`,
        ...(failures.length > 0 ? [`${failures.length} judge failed: ${failures.join('; ')}`] : []),
      ].join('; ');
      return { kind: 'scored', value: median, passed: median >= passValue - FLOATING_POINT_SLACK, reason, modelCalls };
    },
    { judges: judges.map((judge) => judge.config) },
  );
}
