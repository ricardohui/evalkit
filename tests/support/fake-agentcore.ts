import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Reply = { status?: number; contentType?: string; body: string; errorType?: string } | 'never';

export type Invocation = { path: string; sessionId: string; payload: unknown };

export async function fakeAgentCore(reply: (invocation: Invocation) => Reply) {
  const invocations: Invocation[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const invocation = {
        path: decodeURIComponent(request.url ?? ''),
        sessionId: String(request.headers['x-amzn-bedrock-agentcore-runtime-session-id']),
        payload: JSON.parse(body),
      };
      invocations.push(invocation);
      const given = reply(invocation);
      if (given === 'never') return;
      response.writeHead(given.status ?? 200, {
        'content-type': given.contentType ?? 'application/json',
        ...(given.errorType ? { 'x-amzn-errortype': given.errorType } : {}),
      });
      response.end(given.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    invocations,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export const FAKE_AWS_ENVIRONMENT = {
  AWS_ACCESS_KEY_ID: 'test',
  AWS_SECRET_ACCESS_KEY: 'test',
  AWS_SESSION_TOKEN: '',
  AWS_PROFILE: '',
  AWS_CONFIG_FILE: '/nowhere',
  AWS_SHARED_CREDENTIALS_FILE: '/nowhere',
};

export const AGENT_ARN = 'arn:aws:bedrock-agentcore:us-west-2:123456789012:runtime/support-abc';
