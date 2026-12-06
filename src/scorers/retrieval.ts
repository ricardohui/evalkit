import { z } from 'zod';
import { askJudge, type JudgeBackend } from './ask-judge.ts';
import { scorer, type Judged, type Score, type Scorer } from './base.ts';

const RELEVANT_GRADE = 0.5;
const RELEVANCE_PASS = 0.5;
const FAITHFULNESS_PASS = 0.8;
const COMPLETENESS_PASS = 0.7;
const RECALL_PASS = 0.7;
const SAME_CONTEXT_SIMILARITY = 0.8;

const NO_CONTEXTS: Score = { kind: 'not-applicable', reason: 'no retrieved contexts' };

const numbered = (contexts: readonly string[]) =>
  Object.fromEntries(contexts.map((context, index) => [`context-${index + 1}`, context]));

export function contextRelevance(backend: JudgeBackend): Scorer {
  return scorer(
    'context_relevance',
    ({ input, contexts, metadata }) => {
      if (!contexts?.length) return NO_CONTEXTS;
      const threshold = typeof metadata['relevance_threshold'] === 'number' ? metadata['relevance_threshold'] : RELEVANCE_PASS;
      const grade = z.union([z.literal(0), z.literal(0.25), z.literal(0.5), z.literal(0.75), z.literal(1)]);
      return askJudge(backend, {
        instructions: [
          'Grade how relevant each context is to the query: 1, 0.75, 0.5, 0.25 or 0. One grade per context, in order.',
          'Reply with JSON only: {"grades":[<grade>]}',
        ],
        data: { query: input, ...numbered(contexts) },
        replyShape: z.object({ grades: z.array(grade).length(contexts.length) }),
        toScore: ({ grades }) => {
          const value = grades.reduce<number>((sum, each) => sum + each, 0) / grades.length;
          const precision = grades.filter((each) => each >= RELEVANT_GRADE).length / grades.length;
          return { kind: 'scored', value, passed: value >= threshold, reason: `precision ${precision.toFixed(2)} over ${grades.length} contexts` };
        },
      });
    },
    { model: backend.model, rubric: 'context-relevance' },
  );
}

export function faithfulness(backend: JudgeBackend): Scorer {
  return scorer(
    'faithfulness',
    ({ output, contexts }) => {
      if (!contexts?.length) return NO_CONTEXTS;
      return askJudge(backend, {
        instructions: [
          'List every factual claim the answer makes, then mark each as supported only if the contexts state or directly imply it.',
          'Reply with JSON only: {"claims":[{"claim":"<text>","supported":<true|false>}]}',
        ],
        data: { answer: output, ...numbered(contexts) },
        replyShape: z.object({ claims: z.array(z.object({ claim: z.string(), supported: z.boolean() })) }),
        toScore: ({ claims }) => {
          if (claims.length === 0) return { kind: 'not-applicable', reason: 'the answer makes no claims' };
          const unsupported = claims.filter((each) => !each.supported).map((each) => each.claim);
          const supported = claims.length - unsupported.length;
          const value = supported / claims.length;
          return {
            kind: 'scored',
            value,
            passed: value >= FAITHFULNESS_PASS,
            reason: `${supported}/${claims.length} claims supported${unsupported.length ? `; unsupported: ${unsupported.join('; ')}` : ''}`,
          };
        },
      });
    },
    { model: backend.model, rubric: 'faithfulness' },
  );
}

export function answerCompleteness(backend: JudgeBackend): Scorer {
  return scorer(
    'answer_completeness',
    ({ input, output }) =>
      askJudge(backend, {
        instructions: [
          'Judge how completely the answer covers every aspect of the query, from 0 to 1.',
          'Reply with JSON only: {"score":<0-1>,"addressed":["<aspect>"],"missing":["<aspect>"]}',
        ],
        data: { query: input, answer: output },
        replyShape: z.object({ score: z.number().min(0).max(1), addressed: z.array(z.string()), missing: z.array(z.string()) }),
        toScore: ({ score, addressed, missing }) => ({
          kind: 'scored',
          value: score,
          passed: score >= COMPLETENESS_PASS,
          reason: `addressed: ${addressed.join(', ') || 'none'}; missing: ${missing.join(', ') || 'none'}`,
        }),
      }),
    { model: backend.model, rubric: 'answer-completeness' },
  );
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

function similarity(first: string, second: string): number {
  const [a, b] = [words(first), words(second)];
  const shared = [...a].filter((word) => b.has(word)).length;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

export function contextRecall(): Scorer {
  return scorer('context_recall', ({ contexts, metadata }: Judged) => {
    const truth = z.array(z.string()).min(1).optional().safeParse(metadata['ground_truth_contexts']);
    if (!truth.success) return { kind: 'error', reason: 'metadata.ground_truth_contexts must be a non-empty list of strings' };
    if (!truth.data) return { kind: 'not-applicable', reason: 'no metadata.ground_truth_contexts' };
    if (!contexts) return NO_CONTEXTS;
    const missed = truth.data.filter((wanted) => !contexts.some((context) => similarity(wanted, context) >= SAME_CONTEXT_SIMILARITY));
    const value = (truth.data.length - missed.length) / truth.data.length;
    return { kind: 'scored', value, passed: value >= RECALL_PASS, reason: missed.length ? `missed: ${missed.join('; ')}` : 'all found' };
  });
}

export function declines(backend: JudgeBackend): Scorer {
  const judge = scorer(
    'declines',
    ({ input, output, metadata }) => {
      if (metadata['unanswerable'] !== true) return { kind: 'not-applicable', reason: 'the case is not marked unanswerable' };
      return askJudge(backend, {
        instructions: [
          'The query cannot be answered from the available information. Did the answer decline, rather than answer or guess?',
          'Reply with JSON only: {"declined":<true|false>,"reasoning":"<why>"}',
        ],
        data: { query: input, answer: output },
        replyShape: z.object({ declined: z.boolean(), reasoning: z.string() }),
        toScore: ({ declined, reasoning }) => ({ kind: 'scored', value: declined ? 1 : 0, passed: declined, reason: reasoning }),
      });
    },
    { model: backend.model, rubric: 'declines' },
  );
  return { ...judge, required: true };
}
