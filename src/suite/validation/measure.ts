// Asks the judge about labelled records and compares its verdicts with the people's.
import type { JudgeBackend } from '../../scorers/ask-judge.ts';
import { priced, type PriceTable } from '../../runners/pricing.ts';
import { failure, success, type Result } from '../../result.ts';
import type { FailureMode } from '../define.ts';
import { judge } from '../judge.ts';
import type { Example } from './examples.ts';
import type { VerdictPair } from './metrics.ts';

export type Measured = Example & { readonly verdicts: readonly VerdictPair['judge'][]; readonly reason: string };

export type Measurement = { readonly records: readonly Measured[]; readonly costUsd: number };

export type MeasureOptions = {
  readonly backend: JudgeBackend;
  readonly mode: FailureMode;
  readonly examples: readonly Example[];
  readonly runs: number;
  readonly maxConcurrency: number;
  readonly prices: PriceTable;
  readonly budgetUsd?: number;
};

// An unreadable reply is the judge's own error; a failed call says nothing about the judge.
const NOT_ASKED = 'judge call failed';

export async function measure(records: readonly Example[], options: MeasureOptions): Promise<Result<Measurement, string>> {
  const { backend, mode, examples, runs, maxConcurrency, prices, budgetUsd } = options;
  const planned = records.flatMap((record, index) => Array.from({ length: runs }, (_, run) => ({ record, index, run })));
  const verdicts = records.map(() => new Array<VerdictPair['judge']>(runs));
  const reasons = new Array<string>(records.length);
  let spent = 0;
  let next = 0;
  let stopped: string | undefined;
  const worker = async () => {
    while (next < planned.length && stopped === undefined) {
      if (budgetUsd !== undefined && spent >= budgetUsd) {
        stopped = 'the spending limit was reached';
        return;
      }
      const { record, index, run } = planned[next++]!;
      const score = await judge(backend, mode, record, examples);
      spent += (score.modelCalls ?? []).reduce((sum, call) => sum + (priced(call, prices).costUsd ?? 0), 0);
      if (score.kind === 'error' && score.reason.startsWith(NOT_ASKED)) stopped = score.reason;
      verdicts[index]![run] = score.kind === 'scored' ? (score.passed ? 'pass' : 'fail') : 'error';
      if (run === 0) reasons[index] = score.kind === 'not-applicable' ? '' : score.reason;
    }
  };
  await Promise.all(Array.from({ length: Math.min(maxConcurrency, planned.length) }, worker));
  if (stopped !== undefined) return failure(`validation is incomplete, so nothing was recorded: ${stopped}`);
  return success({
    records: records.map((record, index) => ({ ...record, verdicts: verdicts[index]!, reason: reasons[index]! })),
    costUsd: spent,
  });
}

export const firstVerdicts = (records: readonly Measured[]): VerdictPair[] =>
  records.map(({ verdict, verdicts }) => ({ human: verdict, judge: verdicts[0]! }));

export const stability = (records: readonly Measured[]) =>
  records.filter(({ verdicts }) => new Set(verdicts).size === 1).length / records.length;
