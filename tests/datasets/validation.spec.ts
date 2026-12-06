import { describe, expect, it } from 'vitest';
import { validateDataset } from '../../src/datasets/validation.ts';
import { aCase, aDataset } from '../support/mothers.ts';

const issuesFor = (...cases: ReturnType<typeof aCase>[]) =>
  validateDataset(aDataset(...cases)).map(({ severity, caseNumber, message }) => `${severity} ${caseNumber ?? '-'} ${message}`);

describe('dataset validation', () => {
  it('reports an empty dataset and blank inputs as errors', () => {
    expect(issuesFor()).toEqual(['error - dataset is empty']);
    expect(issuesFor(aCase(' '))).toContain('error 1 input is blank');
  });

  it('warns about duplicates, short or echoed expectations, and missing tags and expectations', () => {
    expect(issuesFor(aCase('Hello', 'x'), aCase(' hello '), aCase('same', 'same'))).toEqual([
      'warning 1 expected is shorter than 2 characters',
      'warning 2 input duplicates case 1',
      'warning 3 input equals expected',
      'warning - no case is tagged',
    ]);
    expect(issuesFor({ ...aCase('q'), tags: ['t'] })).toEqual(['warning - no case has an expected output']);
  });
});
