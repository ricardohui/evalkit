import { describe, expect, it } from 'vitest';
import { parseCase, serialiseCases } from '../../src/datasets/loader.ts';
import { evaluate } from '../../src/runners/base.ts';
import { caseIdOf } from '../../src/runners/case-id.ts';
import type { Scorer } from '../../src/scorers/base.ts';
import type { Subject } from '../../src/subjects/subject.ts';
import { aCase, aDataset } from '../support/mothers.ts';

const aReturnConversation = { ...aCase('Yes, return it'), earlierTurns: ['Where is order 17?'] };

const judgedInputs: string[] = [];
const recordingScorer: Scorer = {
  name: 'recording',
  required: false,
  config: {},
  async score({ input }) {
    judgedInputs.push(input);
    return { kind: 'scored', value: 1, passed: true, reason: '' };
  },
};

const run = (subject: Subject) =>
  evaluate({ dataset: aDataset(aReturnConversation), subject, scorers: [recordingScorer], passThreshold: 0.7 });

describe('eval cases with several turns', () => {
  it('gives the subject the earlier turns and shows scorers the whole conversation', async () => {
    const asked: unknown[] = [];

    const report = await run({
      supportsTurns: true,
      async respond(input, earlierTurns) {
        asked.push([earlierTurns, input]);
        return { ok: true, value: { output: 'done', latencyMs: 12 } };
      },
    });

    expect(asked).toEqual([[['Where is order 17?'], 'Yes, return it']]);
    expect(judgedInputs).toEqual([
      'Earlier user messages, already answered:\n- Where is order 17?\nThe message to answer now:\nYes, return it',
    ]);
    expect(report.results[0]).toMatchObject({ outcome: 'passed', latencyMs: 12 });
  });

  it('errors the case when the subject cannot hold a conversation', async () => {
    const report = await run({ respond: async () => ({ ok: true, value: { output: 'done' } }) });

    expect(report.results[0]).toMatchObject({ outcome: 'errored', error: expect.stringContaining('several turns') });
  });

  it('keeps earlier turns through the dataset format', () => {
    const parsed = parseCase(JSON.parse(serialiseCases([aReturnConversation]))[0]);

    expect(parsed).toEqual({ ok: true, value: aReturnConversation });
  });

  it('tells conversations ending in the same words apart', () => {
    expect(caseIdOf(aReturnConversation)).not.toBe(caseIdOf(aCase('Yes, return it')));
  });
});
