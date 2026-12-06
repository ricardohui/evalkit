import { describe, expect, it } from 'vitest';
import { contains, containsAll, exactMatch, levenshteinSimilarity, regexMatch } from '../../src/scorers/deterministic.ts';
import { scoring } from '../support/scoring.ts';

const facts = { metadata: { required_facts: ['Paris', 'Seine'] } };

const score = (output: string, expected?: string, options = {}) =>
  exactMatch(options).score({ input: 'q', output, expected, metadata: {} });
describe('exact match', () => {
  it('ignores case and surrounding space by default', async () => {
    expect(await score(' PARIS\n', 'Paris')).toMatchObject({ kind: 'scored', value: 1, passed: true });
  });

  it('can be case sensitive and unstripped', async () => {
    expect(await score('paris', 'Paris', { caseSensitive: true })).toMatchObject({ passed: false });
    expect(await score('Paris ', 'Paris', { strip: false })).toMatchObject({ passed: false });
  });

  it('is not applicable without an expected output', async () => {
    expect(await score('Paris')).toMatchObject({ kind: 'not-applicable' });
  });
});

describe('text scorers', () => {
  it('contains: finds the expected text ignoring case unless told otherwise', async () => {
    expect(await scoring(contains(), 'It is PARIS.', { expected: 'paris' })).toMatchObject({ passed: true });
    expect(await scoring(contains({ caseSensitive: true }), 'PARIS', { expected: 'paris' })).toMatchObject({ passed: false });
    expect(await scoring(contains(), 'x')).toMatchObject({ kind: 'not-applicable' });
  });

  it('regex match: searches the output and rejects a bad pattern up front', async () => {
    const digits = regexMatch('\\d+');
    expect(digits.ok && (await scoring(digits.value, 'order 42'))).toMatchObject({ passed: true });
    expect(regexMatch('(').ok).toBe(false);
  });

  it('contains all: scores the fraction found and needs all of them by default', async () => {
    expect(await scoring(containsAll(), 'Paris', facts)).toMatchObject({ value: 0.5, passed: false });
    expect(await scoring(containsAll({ threshold: 0.5 }), 'Paris', facts)).toMatchObject({ passed: true });
    expect(await scoring(containsAll(), 'Paris', { metadata: { required_facts: [] } })).toMatchObject({ kind: 'not-applicable' });
    expect(await scoring(containsAll(), 'Paris', { metadata: { required_facts: 'Paris' } })).toMatchObject({ kind: 'error' });
  });

  it('levenshtein: scores similarity of the trimmed lowercased texts', async () => {
    expect(await scoring(levenshteinSimilarity(), ' Colour', { expected: 'color' })).toMatchObject({
      value: 1 - 1 / 6, passed: true,
    });
    expect(await scoring(levenshteinSimilarity(), 'abc', { expected: 'xyz' })).toMatchObject({ value: 0, passed: false });
  });
});
