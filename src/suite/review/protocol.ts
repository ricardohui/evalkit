// evalkit.review-item/v1: everything a reviewer page needs, one item per line.
// Unknown fields are kept, so another producer loses nothing.
import { z } from 'zod';

const message = z.looseObject({ role: z.string(), content: z.string() });

const step = z.discriminatedUnion('kind', [
  z.looseObject({ kind: z.literal('message'), role: z.enum(['assistant', 'user']), content: z.string() }),
  z.looseObject({ kind: z.literal('tool_call'), name: z.string(), input: z.unknown(), id: z.string().optional() }),
  z.looseObject({ kind: z.literal('tool_result'), name: z.string(), output: z.unknown(), isError: z.boolean(), id: z.string().optional() }),
  z.looseObject({
    kind: z.literal('question'),
    content: z.string(),
    options: z.array(z.looseObject({ id: z.string(), label: z.string() })).optional(),
  }),
  z.looseObject({ kind: z.literal('answer'), content: z.string(), optionId: z.string().optional() }),
  z.looseObject({ kind: z.literal('skill_loaded'), name: z.string() }),
]);

const record = z.looseObject({
  recordId: z.string(),
  caseId: z.string(),
  output: z.string(),
  steps: z.array(step),
  artifacts: z.record(z.string(), z.unknown()),
  meta: z.looseObject({
    model: z.string(),
    harness: z.string(),
    target: z.string(),
    versions: z.record(z.string(), z.string()),
    trial: z.number(),
    costUsd: z.number().optional(),
    latencyMs: z.number(),
    turns: z.number(),
    hitTurnCap: z.boolean(),
  }),
});

export const reviewItemSchema = z.looseObject({
  schema: z.literal('evalkit.review-item/v1'),
  itemId: z.string(),
  queueId: z.string(),
  task: z.enum(['open_coding', 'apply_modes', 'gold']),
  record,
  case: z.looseObject({
    id: z.string(),
    input: z.union([
      z.string(),
      z.array(message),
      z.looseObject({ userMessage: z.string(), earlierTurns: z.array(z.string()).optional() }),
    ]),
    reference: z.unknown().optional(),
  }).optional(),
  failureModes: z.array(z.looseObject({
    id: z.string(),
    title: z.string().optional(),
    fail: z.string().optional(),
    pass: z.string().optional(),
  })).default([]),
  prefill: z.array(z.looseObject({ failureMode: z.string(), verdict: z.enum(['pass', 'fail']), reason: z.string() })).default([]),
  reason: z.enum(['random', 'failure', 'uncertainty', 'promoted']),
  blind: z.boolean().default(false),
});

export type ReviewItem = z.infer<typeof reviewItemSchema>;
export type Step = z.infer<typeof step>;
