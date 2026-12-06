import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { agentServer, type Agent } from '../src/server';

let server: Server;
afterEach(() => void server.close());

async function serving(agent: Agent) {
  server = agentServer(agent);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    ping: () => fetch(`${base}/ping`),
    invoke: (body: string, sessionId = 'session-1') =>
      fetch(`${base}/invocations`, {
        method: 'POST',
        headers: { 'x-amzn-bedrock-agentcore-runtime-session-id': sessionId },
        body,
      }),
  };
}

const echo: Agent = async ({ prompt, sessionId }) => `${sessionId}: ${prompt}`;

describe('agent server', () => {
  it('reports healthy', async () => {
    const { ping } = await serving(echo);

    expect(await (await ping()).json()).toEqual({ status: 'Healthy' });
  });

  it('answers a prompt within its session', async () => {
    const { invoke } = await serving(echo);

    const reply = await invoke('{"prompt":"hello"}', 'abc');

    expect(await reply.json()).toEqual({ output: 'abc: hello' });
  });

  it.each(['not json', '{}', '{"prompt":""}'])('rejects the request body %s', async (body) => {
    const { invoke } = await serving(echo);

    expect((await invoke(body)).status).toBe(400);
  });

  it('hides the cause when the agent crashes', async () => {
    const { invoke } = await serving(async () => {
      throw new Error('secret detail');
    });

    const reply = await invoke('{"prompt":"hello"}');

    expect(reply.status).toBe(500);
    expect(await reply.text()).not.toContain('secret detail');
  });
});
