import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentCoreSubject, agentCoreSubjectFrom } from '../../src/subjects/agentcore.ts';
import { AGENT_ARN, FAKE_AWS_ENVIRONMENT, fakeAgentCore } from '../support/fake-agentcore.ts';

beforeAll(() => {
  for (const [name, value] of Object.entries(FAKE_AWS_ENVIRONMENT)) vi.stubEnv(name, value);
});

let server: Awaited<ReturnType<typeof fakeAgentCore>>;
afterEach(() => server.close());

const respondingWith = async (reply: Parameters<typeof fakeAgentCore>[0], options = {}) => {
  server = await fakeAgentCore(reply);
  const subject = agentCoreSubject({ arn: AGENT_ARN, endpoint: server.endpoint, ...options }, { timeoutMs: 2000 });
  return subject.respond('where is my order?');
};

const json = (value: unknown) => () => ({ body: JSON.stringify(value) });

describe('agentcore subject', () => {
  it('sends the input as the prompt in a new session each time, to the qualifier', async () => {
    server = await fakeAgentCore(json({ output: 'ok' }));
    const subject = agentCoreSubject({ arn: AGENT_ARN, endpoint: server.endpoint, qualifier: 'beta' }, { timeoutMs: 2000 });

    await subject.respond('a');
    await subject.respond('b');

    const [first, second] = server.invocations;
    expect(first).toMatchObject({ payload: { prompt: 'a' } });
    expect(first?.path).toContain(AGENT_ARN);
    expect(first?.path).toContain('qualifier=beta');
    expect(first?.sessionId).not.toBe(second?.sessionId);
  });

  it('maps the input into a custom payload and reads a custom output field', async () => {
    const result = await respondingWith(json({ answer: { text: 'shipped' } }), {
      payload: { query: { text: '{{input}}' }, channel: 'eval' },
      outputPath: 'answer.text',
    });

    expect(result).toEqual({ ok: true, value: { output: 'shipped' } });
    expect(server.invocations[0]?.payload).toEqual({ query: { text: 'where is my order?' }, channel: 'eval' });
  });

  it('reads the trajectory and usage the agent reports', async () => {
    const trajectory = { iterations: 1, steps: [{ type: 'tool_call', tool: 'lookup', arguments: {} }] };
    const usage = { inputTokens: 3, outputTokens: 4 };

    expect(await respondingWith(json({ output: 'x', trajectory, usage }))).toEqual({
      ok: true, value: { output: 'x', trajectory, usage },
    });
  });

  it('joins a streamed reply and takes the trajectory from its last event', async () => {
    const body = 'data: "ship"\n\ndata: "ped"\n\ndata: {"trajectory":{"iterations":1,"steps":[]}}\n\n';

    expect(await respondingWith(() => ({ contentType: 'text/event-stream', body }))).toEqual({
      ok: true, value: { output: 'shipped', trajectory: { iterations: 1, steps: [] } },
    });
  });

  it('accepts a plain text or JSON string reply', async () => {
    expect(await respondingWith(() => ({ contentType: 'text/plain', body: 'hi' }))).toMatchObject({ value: { output: 'hi' } });
    server.close();
    expect(await respondingWith(json('hello'))).toMatchObject({ value: { output: 'hello' } });
  });

  it.each([
    ['a reply without the output field', json({ result: 'x' }), 'no "output" in the reply'],
    ['a malformed trajectory', json({ output: 'x', trajectory: { steps: 1 } }), 'malformed trajectory'],
    ['broken JSON', () => ({ body: '{' }), 'not valid JSON'],
    ['a service error', () => ({ status: 404, body: '{"message":"no such agent"}', errorType: 'ResourceNotFoundException' }), 'ResourceNotFoundException'],
    ['silence', () => 'never' as const, 'no reply within'],
  ])('fails on %s', async (_, reply, detail) => {
    const result = await respondingWith(reply);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.detail).toContain(detail);
  });

  it('does not invoke the agent twice when the service fails', async () => {
    await respondingWith(() => ({ status: 500, body: '{}', errorType: 'InternalServerException' }));

    expect(server.invocations).toHaveLength(1);
  });

  it('builds from an ARN or a settings file and explains bad ones', async () => {
    server = await fakeAgentCore(json({ output: 'x' }));

    expect((await agentCoreSubjectFrom(AGENT_ARN, { timeoutMs: 1 })).ok).toBe(true);
    expect(await agentCoreSubjectFrom('/nowhere.json', { timeoutMs: 1 })).toMatchObject({ ok: false });
    expect(await agentCoreSubjectFrom('arn:nonsense', { timeoutMs: 1 })).toMatchObject({
      ok: false, error: expect.stringContaining('AgentCore runtime ARN'),
    });
  });

  it('holds one session for a whole conversation and ends it without a further call', async () => {
    server = await fakeAgentCore(({ payload }) => ({ body: JSON.stringify({ output: `re: ${(payload as { prompt: string }).prompt}` }) }));
    const subject = agentCoreSubject({ arn: AGENT_ARN, endpoint: server.endpoint }, { timeoutMs: 2000 });

    const opened = await subject.converse!();
    const conversation = opened.ok ? opened.value : undefined;
    const first = await conversation?.say('return my order');
    const second = await conversation?.say('A200');
    await conversation?.end();

    expect(first).toEqual({ ok: true, value: { output: 're: return my order' } });
    expect(second).toEqual({ ok: true, value: { output: 're: A200' } });
    expect(server.invocations.map(({ sessionId }) => sessionId)[0]).toBe(server.invocations[1]!.sessionId);
    expect(server.invocations).toHaveLength(2);
  });

  it('reports a failed turn without losing the conversation object', async () => {
    server = await fakeAgentCore(() => ({ status: 500, body: '{}', errorType: 'InternalServerException' }));
    const subject = agentCoreSubject({ arn: AGENT_ARN, endpoint: server.endpoint }, { timeoutMs: 2000 });

    const opened = await subject.converse!();
    const reply = await (opened.ok ? opened.value.say('hi') : undefined);

    expect(reply).toMatchObject({ ok: false, error: { detail: expect.stringContaining('AgentCore invocation failed') } });
  });
});
