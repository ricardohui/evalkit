import { describe, expect, it } from 'vitest';
import { talk } from '../../src/simulator/conversation.ts';
import type { UserMove, SimulatedUser } from '../../src/simulator/simulated-user.ts';
import { failure, success } from '../../src/result.ts';
import type { Conversation } from '../../src/subjects/subject.ts';

const say = (message: string): UserMove => ({ kind: 'say', message });
const done: UserMove = { kind: 'done' };

function aUserPlaying(...moves: UserMove[]): SimulatedUser & { seen: number } {
  const user = {
    seen: 0,
    async next() {
      const move = moves[user.seen++] ?? done;
      return success({ move, usage: { model: 'sim', inputTokens: 3, outputTokens: 1, costUsd: 0.001 } });
    },
  };
  return user;
}

function anAgentReplying(...replies: string[]) {
  const received: string[] = [];
  let closed = false;
  const conversation: Conversation = {
    async say(message) {
      received.push(message);
      const output = replies[received.length - 1] ?? 'ok';
      return success({ output, usage: { model: 'agent', inputTokens: 10, outputTokens: 2, costUsd: 0.01 } });
    },
    async end() {
      closed = true;
    },
  };
  return { conversation, received, isClosed: () => closed };
}

describe('talking with a simulated user', () => {
  it('sends the first message, then each answer, until the user says the goal is met', async () => {
    const agent = anAgentReplying('Which order?', 'Return processed.');
    const user = aUserPlaying(say('Order A200.'), done);

    const result = await talk({ conversation: agent.conversation, user, firstMessage: 'I want to return something', maxTurns: 6 });

    expect(agent.received).toEqual(['I want to return something', 'Order A200.']);
    expect(result).toMatchObject({ ok: true, value: { response: { output: 'Return processed.' }, turns: 2, endedBy: 'goal_met' } });
    expect(agent.isClosed()).toBe(true);
  });

  it('stops at the turn limit when the user would go on', async () => {
    const agent = anAgentReplying('a?', 'b?', 'c?');
    const user = aUserPlaying(say('one'), say('two'), say('three'));

    const result = await talk({ conversation: agent.conversation, user, firstMessage: 'hi', maxTurns: 2 });

    expect(agent.received).toEqual(['hi', 'one']);
    expect(result).toMatchObject({ ok: true, value: { turns: 2, endedBy: 'turn_limit' } });
  });

  it('lets the user confirm the goal after the last allowed turn', async () => {
    const agent = anAgentReplying('Which order?', 'Return processed.');
    const user = aUserPlaying(say('A200'), done);

    const result = await talk({ conversation: agent.conversation, user, firstMessage: 'hi', maxTurns: 2 });

    expect(result).toMatchObject({ ok: true, value: { turns: 2, endedBy: 'goal_met' } });
  });

  it('records who said what, in order, without repeating a reply the agent already traced', async () => {
    const conversation: Conversation = {
      async say(message) {
        return success(message === 'hi'
          ? { output: 'Which order?' }
          : { output: 'Done.', trajectory: { iterations: 1, steps: [{ type: 'tool_call', tool: 'process_return', arguments: {} }, { type: 'response', content: 'Done.' }] } });
      },
      async end() {},
    };

    const result = await talk({ conversation, user: aUserPlaying(say('A200'), done), firstMessage: 'hi', maxTurns: 6 });

    expect(result.ok && result.value.response.trajectory?.steps).toEqual([
      { type: 'user', content: 'hi' },
      { type: 'response', content: 'Which order?' },
      { type: 'user', content: 'A200' },
      { type: 'tool_call', tool: 'process_return', arguments: {} },
      { type: 'response', content: 'Done.' },
    ]);
  });

  it('adds up what the agent and the simulated user cost, separately', async () => {
    const agent = anAgentReplying('Which order?', 'Done.');

    const result = await talk({ conversation: agent.conversation, user: aUserPlaying(say('A200'), done), firstMessage: 'hi', maxTurns: 6 });

    expect(result.ok && result.value.response.usage).toMatchObject({ inputTokens: 20, outputTokens: 4, costUsd: 0.02 });
    expect(result.ok && result.value.simulatorUsage).toHaveLength(2);
  });

  it('fails with the turn when the agent fails, and still ends the conversation', async () => {
    const conversation: Conversation = {
      say: async (message) => (message === 'hi' ? success({ output: 'Which order?' }) : failure({ detail: 'no reply within 5 ms' })),
      async end() { closed = true; },
    };
    let closed = false;

    const result = await talk({ conversation, user: aUserPlaying(say('A200')), firstMessage: 'hi', maxTurns: 6 });

    expect(result).toMatchObject({ ok: false, error: { detail: 'turn 2: no reply within 5 ms' } });
    expect(closed).toBe(true);
  });

  it('fails when the simulated user cannot answer', async () => {
    const agent = anAgentReplying('Which order?');
    const user: SimulatedUser = { next: async () => failure({ detail: 'the simulated user did not reply with JSON: hmm' }) };

    const result = await talk({ conversation: agent.conversation, user, firstMessage: 'hi', maxTurns: 6 });

    expect(result).toMatchObject({ ok: false, error: { detail: 'the simulated user did not reply with JSON: hmm' } });
    expect(agent.isClosed()).toBe(true);
  });

  it('takes tool calls and cost per turn from the traces the agent leaves behind', async () => {
    const conversation: Conversation = {
      say: async (message) => success({ output: message === 'hi' ? 'Which order?' : 'Done.' }),
      turnEvidence: async () => success([
        { trajectory: { iterations: 1, steps: [{ type: 'tool_call', tool: 'lookup_order', arguments: {} }] }, usage: { inputTokens: 4, outputTokens: 1 } },
        { trajectory: { iterations: 2, steps: [{ type: 'tool_call', tool: 'process_return', arguments: {} }] }, usage: { inputTokens: 6, outputTokens: 2 } },
      ]),
      async end() {},
    };

    const result = await talk({ conversation, user: aUserPlaying(say('A200'), done), firstMessage: 'hi', maxTurns: 6 });

    expect(result.ok && result.value.response.trajectory).toEqual({
      iterations: 3,
      steps: [
        { type: 'user', content: 'hi' },
        { type: 'tool_call', tool: 'lookup_order', arguments: {} },
        { type: 'response', content: 'Which order?' },
        { type: 'user', content: 'A200' },
        { type: 'tool_call', tool: 'process_return', arguments: {} },
        { type: 'response', content: 'Done.' },
      ],
    });
    expect(result.ok && result.value.response.usage).toMatchObject({ inputTokens: 10, outputTokens: 3 });
  });

  it('fails when the traces cover a different number of turns than were spoken', async () => {
    const conversation: Conversation = {
      say: async () => success({ output: 'ok' }),
      turnEvidence: async () => success([]),
      async end() {},
    };

    const result = await talk({ conversation, user: aUserPlaying(done), firstMessage: 'hi', maxTurns: 6 });

    expect(result).toMatchObject({ ok: false, error: { detail: 'the traces cover 0 turns, but 1 were spoken' } });
  });
});
