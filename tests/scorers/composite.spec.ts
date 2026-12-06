import { describe, expect, it } from 'vitest';
import { allOf, anyOf } from '../../src/scorers/composite.ts';
import { binaryScore, type Score, type Scorer } from '../../src/scorers/base.ts';
import { scoring } from '../support/scoring.ts';

const yielding = (score: Score): Scorer => ({ name: score.reason, required: false,
  config: {}, score: async () => score });
const pass = yielding(binaryScore(true, 'good'));
const fail = yielding(binaryScore(false, 'bad'));
const broken = yielding({ kind: 'error', reason: 'down' });
const silent = yielding({ kind: 'not-applicable', reason: 'nothing' });

describe('composite scorers', () => {
  it('all of: passes only when every applicable child passes', async () => {
    expect(await scoring(allOf([pass, silent]), 'o')).toMatchObject({ value: 1, passed: true });
    expect(await scoring(allOf([pass, fail]), 'o')).toMatchObject({ value: 0, reason: 'bad: bad' });
    expect(await scoring(allOf([fail, broken]), 'o')).toMatchObject({ kind: 'error' });
  });

  it('any of: passes on one pass, even beside a broken child', async () => {
    expect(await scoring(anyOf([broken, pass]), 'o')).toMatchObject({ value: 1, passed: true });
    expect(await scoring(anyOf([fail, broken]), 'o')).toMatchObject({ kind: 'error' });
    expect(await scoring(anyOf([fail]), 'o')).toMatchObject({ passed: false, reason: 'no scorer passed' });
    expect(await scoring(anyOf([silent]), 'o')).toMatchObject({ kind: 'not-applicable' });
  });
});
