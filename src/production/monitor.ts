import { createHash } from 'node:crypto';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import type { Suite, SuiteCase } from '../suite/define.ts';
import { assess } from '../suite/run.ts';
import { redactPii } from './guardrails.ts';

const DEFAULT_RATE = 0.05;
const HASH_SPACE = 2 ** 32;

export type Verdict = {
  readonly failureMode: string;
  readonly assessor: string;
  readonly outcome: 'pass' | 'fail' | 'error';
  readonly reason: string;
};

export type ProductionSample = {
  readonly requestId: string;
  readonly at: string;
  readonly input: string;
  readonly output: string;
  readonly verdicts: readonly Verdict[];
};

export type SampleStore = {
  add(sample: ProductionSample): Promise<void>;
  samples(): Promise<ProductionSample[]>;
};

export const sampled = (requestId: string, rate: number): boolean =>
  createHash('sha256').update(requestId).digest().readUInt32BE(0) / HASH_SPACE < rate;

export type MonitorOptions = {
  readonly store: SampleStore;
  // The failure modes to watch, and how to check each; usually a suite.
  readonly suite: Pick<Suite, 'failureModes' | 'assessors'>;
  // Needed only when the suite has judge assessors.
  readonly modelRunner?: (provider: 'claude' | 'bedrock') => ModelRunner;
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

const noModelRunner = (): never => {
  throw new Error('the suite has a judge assessor but monitor was given no modelRunner');
};

export function monitor({ store, suite, modelRunner = noModelRunner, rate = DEFAULT_RATE, strata = {}, now = () => new Date(), onFailure }: MonitorOptions) {
  return {
    // Call without awaiting on the request path; it never rejects.
    async observe({ requestId, input, output, stratum }: ProductionRequest): Promise<void> {
      try {
        const chosenRate = stratum !== undefined && Object.hasOwn(strata, stratum) ? strata[stratum]! : rate;
        if (!sampled(requestId, chosenRate)) return;
        const scrubbed = { input: redactPii(input).text, output: redactPii(output).text };
        const evalCase: SuiteCase = { id: requestId, input: { userMessage: scrubbed.input } };
        const record = { output: { text: scrubbed.output }, startingFiles: {} };
        const assessed = await Promise.all(
          suite.assessors.map((assessor) => assess({ suite, modelRunner }, assessor, record, evalCase)),
        );
        const verdicts = assessed.flatMap(({ judgement }) =>
          judgement.outcome === 'not_applicable'
            ? []
            : [{
                failureMode: judgement.failureMode,
                assessor: judgement.assessor,
                outcome: judgement.outcome,
                reason: redactPii(judgement.reason).text,
              }]);
        await store.add({ requestId, at: now().toISOString(), ...scrubbed, verdicts });
      } catch (error) {
        onFailure?.(error);
      }
    },
  };
}
