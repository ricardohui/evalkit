import type { Dataset, EvalCase } from '../../src/types.ts';
import type { Subject } from '../../src/subjects/subject.ts';

export const aCase = (input: string, expected?: string): EvalCase => ({
  input,
  metadata: {},
  tags: [],
  ...(expected === undefined ? {} : { expected }),
});

export const aDataset = (...cases: EvalCase[]): Dataset => ({ name: 'capitals', cases });

export const aSubjectAnswering = (answers: Record<string, string>): Subject => ({
  async respond(input) {
    const output = answers[input];
    return output === undefined
      ? { ok: false, error: { detail: `no answer for ${input}` } }
      : { ok: true, value: { output } };
  },
});
