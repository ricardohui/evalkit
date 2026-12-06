import { describe, expect, it } from 'vitest';
import { textReport } from '../../src/reporters/console.ts';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { binaryScore, scorer } from '../../src/scorers/base.ts';

const named = (name: string, passes: (input: string) => boolean) =>
  scorer(name, ({ input }) => binaryScore(passes(input), name));

const cases = ['good', 'bad-retrieval', 'bad-generation', 'bad-both'].map((input) => ({ input, metadata: {}, tags: [] }));

describe('retrieval diagnosis', () => {
  it('shares cases between retrieval, generation, both and no problem, with advice', async () => {
    const report = await evaluate({
      dataset: { name: 'rag', cases },
      subject: { respond: async () => success({ output: 'o' }) },
      scorers: [
        named('context_relevance', (input) => !/retrieval|both/.test(input)),
        named('faithfulness', (input) => !/generation|both/.test(input)),
      ],
      passThreshold: 0.7,
    });

    expect(report.diagnosis).toEqual({ retrieval: 1, generation: 1, both: 1, none: 1 });
    expect(textReport(report)).toContain('diagnosis: retrieval 25%, generation 25%, both 25%, no problem 25%');
    expect(textReport(report)).toContain('retrieval: fix chunking');
  });

  it('passes the subject contexts to scorers, else those in the case metadata', async () => {
    const seen: unknown[] = [];
    await evaluate({
      dataset: {
        name: 'rag',
        cases: [
          { input: 'own', metadata: { retrieved_contexts: ['from case'] }, tags: [] },
          { input: 'none', metadata: { retrieved_contexts: ['from case'] }, tags: [] },
        ],
      },
      subject: { respond: async (input) => success({ output: 'o', ...(input === 'own' ? { contexts: ['from subject'] } : {}) }) },
      scorers: [scorer('spy', ({ input, contexts }) => (seen.push([input, contexts]), binaryScore(true, '')))],
      passThreshold: 0.7,
      maxConcurrency: 1,
    });

    expect(seen).toEqual([['own', ['from subject']], ['none', ['from case']]]);
  });
});
