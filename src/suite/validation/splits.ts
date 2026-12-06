// Cases, not records, are split: trials of one case resemble each other (docs/adr/0005).
import { createHash } from 'node:crypto';

export const SPLITS = ['train', 'dev', 'test'] as const;
export type Split = (typeof SPLITS)[number];
export type Splits = Readonly<Record<string, Split>>;
export type Verdict = 'pass' | 'fail';
export type Labelled = { readonly caseId: string; readonly verdict: Verdict };

const SHARES: Readonly<Record<Split, number>> = { train: 0.15, dev: 0.425, test: 0.425 };
export const MINIMUM_PER_VERDICT = 30;
const VERDICTS = ['pass', 'fail'] as const;

export const stableOrder = (id: string) => createHash('sha256').update(id).digest('hex');

export function assignSplits(records: readonly Labelled[], existing: Splits): Splits {
  const total = (verdict: Verdict) => records.filter((each) => each.verdict === verdict).length;
  const filled: Record<Split, Record<Verdict, number>> = {
    train: { pass: 0, fail: 0 }, dev: { pass: 0, fail: 0 }, test: { pass: 0, fail: 0 },
  };
  const byCase = Map.groupBy(records, (each) => each.caseId);
  const place = (caseId: string, split: Split) => {
    for (const { verdict } of byCase.get(caseId) ?? []) filled[split][verdict]++;
  };
  const splits: Record<string, Split> = { ...existing };
  for (const [caseId, split] of Object.entries(existing)) place(caseId, split);

  const unassigned = [...byCase.keys()]
    .filter((caseId) => !(caseId in existing))
    .sort((a, b) => byCase.get(b)!.length - byCase.get(a)!.length || stableOrder(a).localeCompare(stableOrder(b)));
  for (const caseId of unassigned) {
    const room = (split: Split) =>
      byCase.get(caseId)!.reduce((sum, { verdict }) => sum + 1 - filled[split][verdict] / (SHARES[split] * total(verdict)), 0);
    const chosen = SPLITS.reduce((best, split) => (room(split) > room(best) ? split : best));
    splits[caseId] = chosen;
    place(caseId, chosen);
  }
  return splits;
}

export function shortfalls(records: readonly Labelled[], splits: Splits): string[] {
  return (['dev', 'test'] as const).flatMap((split) =>
    VERDICTS.flatMap((verdict) => {
      const have = records.filter((each) => splits[each.caseId] === split && each.verdict === verdict).length;
      const missing = MINIMUM_PER_VERDICT - have;
      return missing > 0 ? [`${split} needs ${missing} more ${verdict === 'pass' ? 'Pass' : 'Fail'} labels (has ${have})`] : [];
    }));
}
