import { createHash } from 'node:crypto';
import type { Scorer } from '../scorers/base.ts';
import type { NamedScore } from '../types.ts';
import { redactPii } from './guardrails.ts';

const DEFAULT_RATE = 0.05;
const PASS_THRESHOLD = 0.7;
const HASH_SPACE = 2 ** 32;

export type ProductionSample = {
  readonly requestId: string;
  readonly at: string;
  readonly input: string;
  readonly output: string;
  readonly scores: readonly NamedScore[];
  readonly outcome: 'passed' | 'failed' | 'errored';
};

export type SampleStore = {
  add(sample: ProductionSample): Promise<void>;
  samples(): Promise<ProductionSample[]>;
};

export const sampled = (requestId: string, rate: number): boolean =>
  createHash('sha256').update(requestId).digest().readUInt32BE(0) / HASH_SPACE < rate;

export type MonitorOptions = {
  readonly store: SampleStore;
  readonly scorers: readonly Scorer[];
  readonly rate?: number;
  readonly strata?: Readonly<Record<string, number>>;
  readonly now?: () => Date;
  readonly onFailure?: (error: unknown) => void;
};

export type ProductionRequest = {
  readonly requestId: string;
  readonly input: string;
  readonly output: string;
  readonly stratum?: string;
};

export function monitor({ store, scorers, rate = DEFAULT_RATE, strata = {}, now = () => new Date(), onFailure }: MonitorOptions) {
  return {
    // Call without awaiting on the request path; it never rejects.
    async observe({ requestId, input, output, stratum }: ProductionRequest): Promise<void> {
      try {
        const chosenRate = stratum !== undefined && Object.hasOwn(strata, stratum) ? strata[stratum]! : rate;
        if (!sampled(requestId, chosenRate)) return;
        const judged = { input: redactPii(input).text, output: redactPii(output).text, expected: undefined, metadata: {} };
        const scores = await Promise.all(
          scorers.map(async (scorer): Promise<NamedScore> => {
            try {
              return { scorer: scorer.name, ...(await scorer.score(judged)) };
            } catch (error) {
              return { scorer: scorer.name, kind: 'error', reason: redactPii(String(error)).text };
            }
          }),
        );
        await store.add({
          requestId,
          at: now().toISOString(),
          input: judged.input,
          output: judged.output,
          scores: scores.map((score) => ({ ...score, reason: redactPii(score.reason).text })),
          outcome: outcomeOf(scores),
        });
      } catch (error) {
        onFailure?.(error);
      }
    },
  };
}

function outcomeOf(scores: readonly NamedScore[]): ProductionSample['outcome'] {
  const values = scores.flatMap((score) => (score.kind === 'scored' ? [score.value] : []));
  if (values.length === 0 || scores.some((score) => score.kind === 'error')) return 'errored';
  return values.reduce((sum, value) => sum + value, 0) / values.length >= PASS_THRESHOLD ? 'passed' : 'failed';
}
