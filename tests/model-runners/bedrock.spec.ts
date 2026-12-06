import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bedrockRunner } from '../../src/model-runners/bedrock.ts';
import { converseReply, fakeBedrock } from '../support/fake-bedrock.ts';
import { FAKE_AWS_ENVIRONMENT } from '../support/fake-agentcore.ts';

beforeAll(() => {
  for (const [name, value] of Object.entries(FAKE_AWS_ENVIRONMENT)) vi.stubEnv(name, value);
});

let server: Awaited<ReturnType<typeof fakeBedrock>>;
afterEach(() => server.close());

const complete = async (reply: Parameters<typeof fakeBedrock>[0], request = {}) => {
  server = await fakeBedrock(reply);
  const runner = bedrockRunner({ region: 'us-east-1', endpoint: server.endpoint, timeoutMs: 1500 });
  return runner.complete({ model: 'some.model', prompt: 'hello', ...request });
};

const failing = (status: number, errorType: string, message = 'x') => () => ({ status, errorType, body: { message } });

describe('bedrock model runner', () => {
  it('sends a converse request and reads text, skipping reasoning, with cached tokens as input', async () => {
    const result = await complete(() => converseReply('hi'), { systemPrompt: 'brief', temperature: 0, maxOutputTokens: 99 });

    expect(result).toMatchObject({
      ok: true,
      value: { text: 'hi', usage: { inputTokens: 152, outputTokens: 7 }, settingsNotApplied: [] },
    });
    expect(result.ok && 'costUsd' in result.value).toBe(false);
    expect(server.calls[0]?.path).toBe('/model/some.model/converse');
    expect(server.calls[0]?.body).toEqual({
      system: [{ text: 'brief' }],
      messages: [{ role: 'user', content: [{ text: 'hello' }] }],
      inferenceConfig: { temperature: 0, maxTokens: 99 },
    });
  });

  it('drops a temperature the model refuses and says so', async () => {
    const result = await complete(
      ({ body }) =>
        body.inferenceConfig?.temperature === undefined
          ? converseReply('hi')
          : { status: 400, errorType: 'ValidationException', body: { message: '`temperature` is not supported by this model' } },
      { temperature: 0 },
    );

    expect(result).toMatchObject({ ok: true, value: { settingsNotApplied: ['temperature'] } });
    expect(server.calls).toHaveLength(2);
  });

  it.each([
    [429, 'ThrottlingException', 'throttled'],
    [503, 'ServiceUnavailableException', 'unavailable'],
    [500, 'InternalServerException', 'unavailable'],
    [403, 'AccessDeniedException', 'rejected'],
    [400, 'ValidationException', 'rejected'],
  ])('translates %s %s to %s without retrying itself', async (status, errorType, kind) => {
    expect(await complete(failing(status, errorType))).toMatchObject({ ok: false, error: { kind } });
    expect(server.calls).toHaveLength(1);
  });

  it('treats an unreachable endpoint as unavailable, so it is retried', async () => {
    server = await fakeBedrock(() => 'never');
    const runner = bedrockRunner({ region: 'us-east-1', endpoint: 'http://127.0.0.1:9', timeoutMs: 1500 });

    expect(await runner.complete({ model: 'm', prompt: 'p' })).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
  });

  it('reports a reply cut off before any text, and silence', async () => {
    expect(await complete(() => converseReply('', 'max_tokens'))).toMatchObject({
      ok: false, error: { kind: 'unreadable-reply', detail: 'no text in the reply (stop reason: max_tokens)' },
    });
    server.close();
    expect(await complete(() => 'never')).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  });
});
