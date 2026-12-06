import { identityOf } from '../runners/case-id.ts';
import type { Dataset, EvalCase } from '../types.ts';

const SHORTEST_PLAUSIBLE_EXPECTED = 2;

export type ValidationIssue = {
  readonly severity: 'error' | 'warning';
  readonly caseNumber?: number;
  readonly message: string;
};

export function validateDataset({ cases }: Dataset): ValidationIssue[] {
  if (cases.length === 0) return [{ severity: 'error', message: 'dataset is empty' }];

  const firstSeen = new Map<string, number>();
  const perCase = cases.flatMap((evalCase, index) => {
    const caseNumber = index + 1;
    const key = identityOf(evalCase).trim().toLowerCase();
    const duplicateOf = firstSeen.get(key);
    if (duplicateOf === undefined) firstSeen.set(key, caseNumber);
    return caseIssues(evalCase, duplicateOf).map((issue) => ({ ...issue, caseNumber }));
  });

  const datasetWide: ValidationIssue[] = [];
  if (cases.every((evalCase) => evalCase.tags.length === 0)) {
    datasetWide.push({ severity: 'warning', message: 'no case is tagged' });
  }
  if (cases.every((evalCase) => evalCase.expected === undefined)) {
    datasetWide.push({ severity: 'warning', message: 'no case has an expected output' });
  }
  return [...perCase, ...datasetWide];
}

function caseIssues({ input, expected }: EvalCase, duplicateOf: number | undefined): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const warn = (message: string) => issues.push({ severity: 'warning', message });
  if (input.trim() === '') issues.push({ severity: 'error', message: 'input is blank' });
  if (duplicateOf !== undefined) warn(`input duplicates case ${duplicateOf}`);
  if (expected !== undefined && expected.length < SHORTEST_PLAUSIBLE_EXPECTED) {
    warn(`expected is shorter than ${SHORTEST_PLAUSIBLE_EXPECTED} characters`);
  }
  if (expected !== undefined && expected === input) warn('input equals expected');
  return issues;
}
