import { identityOf } from '../runners/case-id.ts';
import type { Dataset, EvalCase } from '../types.ts';

export type DatasetDiff = {
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly changedExpected: readonly string[];
  readonly changedTags: readonly string[];
};

const byInput = ({ cases }: Dataset) => new Map(cases.map((evalCase) => [identityOf(evalCase), evalCase]));

export function diffDatasets(before: Dataset, after: Dataset): DatasetDiff {
  const [old, current] = [byInput(before), byInput(after)];
  const missingFrom = (from: Map<string, EvalCase>, other: Map<string, EvalCase>) =>
    [...from.keys()].filter((input) => !other.has(input));
  const changed = (differs: (a: EvalCase, b: EvalCase) => boolean) =>
    [...current.values()].flatMap((evalCase) => {
      const previous = old.get(identityOf(evalCase));
      return previous && differs(previous, evalCase) ? [evalCase.input] : [];
    });
  const tagsOf = ({ tags }: EvalCase) => JSON.stringify([...tags].sort());
  return {
    added: missingFrom(current, old),
    removed: missingFrom(old, current),
    changedExpected: changed((a, b) => a.expected !== b.expected),
    changedTags: changed((a, b) => tagsOf(a) !== tagsOf(b)),
  };
}
