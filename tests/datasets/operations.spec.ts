import { describe, expect, it } from 'vitest';
import { datasetStats, filterByTag, sample } from '../../src/datasets/operations.ts';
import { aCase, aDataset } from '../support/mothers.ts';

const tagged = (input: string, ...tags: string[]) => ({ ...aCase(input), tags });
const dataset = aDataset(tagged('a', 'easy'), tagged('b', 'hard'), { ...aCase('c', 'x'), tags: ['easy'] });
const inputs = (cases: readonly { input: string }[]) => cases.map((evalCase) => evalCase.input);

describe('dataset operations', () => {
  it('filters by tag and names the result', () => {
    const easy = filterByTag(dataset, 'easy');

    expect([easy.name, inputs(easy.cases)]).toEqual(['capitals[easy]', ['a', 'c']]);
  });

  it('samples reproducibly and never more than exist', () => {
    expect(sample(dataset, 2)).toEqual(sample(dataset, 2));
    expect(inputs(sample(dataset, 2).cases)).toHaveLength(2);
    expect(inputs(sample(dataset, 9).cases).sort()).toEqual(['a', 'b', 'c']);
  });

  it('counts cases, expectations and tags', () => {
    expect(datasetStats(dataset)).toEqual({
      name: 'capitals', total: 3, withExpected: 1, withoutExpected: 2, tags: { easy: 2, hard: 1 },
    });
  });
});
