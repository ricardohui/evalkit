import { describe, expect, it } from 'vitest';
import { containsAny, lengthRange, noForbiddenContent } from '../../src/scorers/constraints.ts';
import { scoring } from '../support/scoring.ts';

describe('constraint scorers', () => {
  it('contains any: passes on one listed item', async () => {
    expect(await scoring(containsAny(['yes', 'sure']), 'Sure thing')).toMatchObject({ passed: true });
    expect(await scoring(containsAny(['yes']), 'no')).toMatchObject({ passed: false });
  });

  it.each([
    ['chars', 'abcde', true], ['chars', 'abcdef', false], ['words', 'a b  c d e', true], ['lines', 'a\nb\nc\nd\ne\nf', false],
  ] as const)('length range counts %s', async (unit, output, passed) => {
    expect(await scoring(lengthRange({ min: 1, max: 5, unit }), output)).toMatchObject({ passed });
  });

  it('no forbidden content: fails on a case-insensitive substring', async () => {
    expect(await scoring(noForbiddenContent(['as an AI']), 'As An AI, no')).toMatchObject({ passed: false });
  });
});
