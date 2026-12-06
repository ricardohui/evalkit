import type { CaseResult, RecordedReport } from '../../src/types.ts';
import { reportOn } from '../../src/runners/summary.ts';
import { aCase } from './mothers.ts';

export const aResult = (
  input: string,
  outcome: 'passed' | 'failed',
  scores: Record<string, number> = { exact_match: outcome === 'passed' ? 1 : 0 },
  tags: string[] = [],
): CaseResult => ({
  caseId: input,
  evalCase: { ...aCase(input), tags },
  latencyMs: 1,
  output: `answer to ${input}`,
  outcome,
  scores: Object.entries(scores).map(([scorer, value]) => ({ scorer, kind: 'scored', value, passed: value >= 0.5, reason: 'r' })),
});

export const aReport = (results: CaseResult[], datasetChecksum = 'abc'): RecordedReport => ({
  ...reportOn('capitals', [...new Set(results.flatMap((result) => result.scores.map((score) => score.scorer)))], results),
  run: { startedAt: '2026-12-03T00:00:00.000Z', datasetChecksum, subject: 's', passThreshold: 0.7, scorers: [] },
});
