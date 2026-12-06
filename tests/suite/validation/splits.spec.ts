import { describe, expect, it } from 'vitest';
import { assignSplits, shortfalls } from '../../../src/suite/validation/splits.ts';
import { agreedVerdicts } from '../../../src/suite/validation/labels.ts';
import { aLabel } from '../../support/labels.ts';

const cases = (count: number, trials = 1) =>
  Array.from({ length: count }, (_, index) =>
    Array.from({ length: trials }, (_, trial) => ({
      recordId: `r/case${index}/${trial}`,
      caseId: `case${index}`,
      verdict: index % 2 ? ('fail' as const) : ('pass' as const),
    }))).flat();

const count = (records: ReturnType<typeof cases>, splits: Record<string, string>, split: string, verdict: string) =>
  records.filter((each) => splits[each.caseId] === split && each.verdict === verdict).length;

describe('splitting labelled cases', () => {
  it('REQ-191: gives train 15% and dev and test the rest, balancing pass and fail', () => {
    const records = cases(200);

    const splits = assignSplits(records, {});

    for (const verdict of ['pass', 'fail']) {
      expect(count(records, splits, 'train', verdict)).toBe(15);
      expect([42, 43]).toContain(count(records, splits, 'dev', verdict));
      expect([42, 43]).toContain(count(records, splits, 'test', verdict));
    }
  });

  it('REQ-191: never moves a case that already has a split', () => {
    const first = assignSplits(cases(20), {});

    const later = assignSplits(cases(60, 2), first);

    expect(later).toMatchObject(first);
    expect(Object.keys(later)).toHaveLength(60);
  });

  it('REQ-191: says how many labels dev and test are short of', () => {
    const records = cases(40);

    expect(shortfalls(records, assignSplits(records, {}))).toEqual([
      expect.stringContaining('dev needs'), expect.stringContaining('dev needs'),
      expect.stringContaining('test needs'), expect.stringContaining('test needs'),
    ]);
    expect(shortfalls(cases(200), assignSplits(cases(200), {}))).toEqual([]);
  });

  it('REQ-190/191: takes the latest label, ignores deferred and AI-assisted ones, and drops disagreements', () => {
    const labels = [
      aLabel({ recordId: 'corrected', labelId: '1', verdict: 'pass' }),
      aLabel({ recordId: 'corrected', labelId: '2', verdict: 'fail', supersedes: '1' }),
      aLabel({ recordId: 'deferred', verdict: 'defer' }),
      aLabel({ recordId: 'assisted', aiAssisted: true }),
      aLabel({ recordId: 'disputed', annotator: 'sam', verdict: 'pass' }),
      aLabel({ recordId: 'disputed', annotator: 'kim', verdict: 'fail' }),
    ];

    expect(agreedVerdicts(labels)).toEqual({ verdicts: new Map([['corrected', 'fail']]), disputed: 1 });
  });
});
