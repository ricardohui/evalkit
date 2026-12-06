import { describe, expect, it } from 'vitest';
import { answerCompleteness, contextRecall, contextRelevance, declines, faithfulness } from '../../src/scorers/retrieval.ts';
import { aModelAnswering } from '../support/models.ts';
import { scoring } from '../support/scoring.ts';

const judging = (verdict: unknown) => ({ runner: aModelAnswering(JSON.stringify(verdict)).runner, model: 'j' });
const twoContexts = { contexts: ['Refunds take 5 days.', 'We sell shoes.'] };

describe('context relevance', () => {
  it('averages the grades and reports precision', async () => {
    const score = await scoring(contextRelevance(judging({ grades: [1, 0.25] })), 'a', twoContexts);

    expect(score).toMatchObject({ value: 0.625, passed: true, reason: 'precision 0.50 over 2 contexts' });
  });

  it('honours a relevance threshold set on the case', async () => {
    const score = await scoring(contextRelevance(judging({ grades: [1, 0.25] })), 'a', {
      ...twoContexts, metadata: { relevance_threshold: 0.7 },
    });

    expect(score).toMatchObject({ passed: false });
  });

  it.each([
    ['too few grades', { grades: [1] }],
    ['a grade off the scale', { grades: [1, 0.6] }],
  ])('is a scorer error on %s', async (_, verdict) => {
    expect(await scoring(contextRelevance(judging(verdict)), 'a', twoContexts)).toMatchObject({ kind: 'error' });
  });
});

describe('faithfulness', () => {
  const claims = (...supported: boolean[]) => ({ claims: supported.map((each, index) => ({ claim: `c${index}`, supported: each })) });

  it('is the share of supported claims, listing the unsupported ones', async () => {
    const score = await scoring(faithfulness(judging(claims(true, true, true, false))), 'a', twoContexts);

    expect(score).toMatchObject({ value: 0.75, passed: false, reason: '3/4 claims supported; unsupported: c3' });
  });

  it('is not applicable when the answer makes no claims', async () => {
    expect(await scoring(faithfulness(judging(claims())), 'a', twoContexts)).toMatchObject({ kind: 'not-applicable' });
  });
});

describe('without retrieved contexts', () => {
  it.each([contextRelevance, faithfulness])('%o is not applicable and calls no judge', async (create) => {
    const model = aModelAnswering('unused');

    expect(await scoring(create({ runner: model.runner, model: 'j' }), 'a')).toMatchObject({ kind: 'not-applicable' });
    expect(model.requests).toHaveLength(0);
  });
});

describe('answer completeness', () => {
  it('lists what is missing and passes at 0.7', async () => {
    const verdict = { score: 0.7, addressed: ['price'], missing: ['delivery'] };

    expect(await scoring(answerCompleteness(judging(verdict)), 'a')).toMatchObject({
      value: 0.7, passed: true, reason: 'addressed: price; missing: delivery',
    });
  });
});

describe('context recall', () => {
  const truth = (...contexts: string[]) => ({ ...twoContexts, metadata: { ground_truth_contexts: contexts } });

  it('matches contexts by shared words and lists the misses', async () => {
    const score = await scoring(contextRecall(), 'a', truth('refunds take 5 days', 'Shipping is free'));

    expect(score).toMatchObject({ value: 0.5, passed: false, reason: 'missed: Shipping is free' });
  });

  it('is not applicable without ground truth', async () => {
    expect(await scoring(contextRecall(), 'a', twoContexts)).toMatchObject({ kind: 'not-applicable' });
  });
});

describe('unanswerable cases', () => {
  const unanswerable = { metadata: { unanswerable: true } };

  it('requires the subject to decline', async () => {
    const scorer = declines(judging({ declined: false, reasoning: 'made something up' }));

    expect(scorer.required).toBe(true);
    expect(await scoring(scorer, 'a', unanswerable)).toMatchObject({ value: 0, passed: false });
  });

  it('does not apply to other cases', async () => {
    expect(await scoring(declines(judging({})), 'a')).toMatchObject({ kind: 'not-applicable' });
  });
});
