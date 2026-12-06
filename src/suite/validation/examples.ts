import type { Evidence } from './evidence.ts';
import { stableOrder, type Splits, type Verdict } from './splits.ts';

export type Example = Evidence & { readonly verdict: Verdict };

const PER_VERDICT = 2;

export const labelledRecords = (records: readonly Evidence[], verdicts: ReadonlyMap<string, Verdict>): Example[] =>
  [...new Map(records.map((each) => [each.recordId, each])).values()].flatMap((record) => {
    const verdict = verdicts.get(record.recordId);
    return verdict ? [{ ...record, verdict }] : [];
  });

// Chosen the same way every time, so a run shows the judge what its validation showed it.
export const fewShot = (labelled: readonly Example[], splits: Splits): Example[] =>
  (['pass', 'fail'] as const).flatMap((verdict) =>
    labelled
      .filter((each) => splits[each.caseId] === 'train' && each.verdict === verdict)
      .sort((a, b) => stableOrder(a.recordId).localeCompare(stableOrder(b.recordId)))
      .slice(0, PER_VERDICT));
