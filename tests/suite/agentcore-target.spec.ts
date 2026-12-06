import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { targets } from '../../src/suite/targets.ts';

const context = { suiteFolder: '.', timeoutMs: 5000, agentRunner: () => { throw new Error('not used'); } };

describe('the AgentCore target', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('REQ-188: invokes the runtime and returns its answer, against a local stand-in', async () => {
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'test');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'test');
    const server = createServer((_, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ output: 'shipped' }));
    });
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const arn = 'arn:aws:bedrock-agentcore:us-east-1:123456789012:runtime/stand-in';

    const prepared = await targets.agentCore({ arn, endpoint }).prepare(context);
    const response = prepared.ok ? await prepared.value.subject.respond('where is it') : prepared;
    server.close();

    expect(response).toMatchObject({ ok: true, value: { output: 'shipped' } });
  });

  it('refuses something that is not a runtime ARN', async () => {
    expect(await targets.agentCore({ arn: 'nope' }).prepare(context)).toMatchObject({ ok: false });
  });
});
