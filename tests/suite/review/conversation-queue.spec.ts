import { describe, expect, it } from 'vitest';
import { caseOf } from '../../../src/suite/define.ts';
import { reviewQueue } from '../../../src/suite/review/queue.ts';

const result = (conversation?: { turns: number; endedBy: 'goal_met' | 'turn_limit' }) => ({
  suiteId: 's',
  startedAt: '2026-12-06T00:00:00.000Z',
  target: { label: 'claude', model: 'haiku' },
  trials: [{
    caseId: 'return',
    trial: 1,
    output: 'Return processed.',
    judgements: [{ outcome: 'fail' }],
    ...(conversation ? { conversation } : {}),
    trajectory: {
      iterations: 2,
      steps: [
        { type: 'user' as const, content: 'I want to return something' },
        { type: 'response' as const, content: 'Which order?' },
        { type: 'user' as const, content: 'A200' },
        { type: 'response' as const, content: 'Return processed.' },
      ],
    },
  }],
});

const simulated = caseOf({
  id: 'return',
  input: { userMessage: 'I want to return something', simulatedUser: { goal: 'return it', facts: ['A200'] } },
});

const queueOf = (saved: ReturnType<typeof result>) =>
  reviewQueue({ queueId: 'q', task: 'open_coding', cases: [simulated], results: [saved], select: 'failures' }).items[0]!.record;

describe('reviewing a conversation with a simulated user', () => {
  it('REQ-210: shows each side in order, with the opening message once', () => {
    const { steps } = queueOf(result({ turns: 2, endedBy: 'goal_met' }));

    expect(steps).toEqual([
      { kind: 'message', role: 'user', content: 'I want to return something' },
      { kind: 'message', role: 'assistant', content: 'Which order?' },
      { kind: 'message', role: 'user', content: 'A200' },
      { kind: 'message', role: 'assistant', content: 'Return processed.' },
    ]);
  });

  it('REQ-210: tells the reviewer how many turns it took and whether the limit was hit', () => {
    expect(queueOf(result({ turns: 2, endedBy: 'goal_met' })).meta).toMatchObject({ turns: 2, hitTurnCap: false });
    expect(queueOf(result({ turns: 6, endedBy: 'turn_limit' })).meta).toMatchObject({ turns: 6, hitTurnCap: true });
  });
});
