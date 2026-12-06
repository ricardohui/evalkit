import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Reply = { status?: number; body: unknown; errorType?: string } | 'never';

export type ConverseCall = { path: string; body: any };

export async function fakeBedrock(reply: (call: ConverseCall) => Reply) {
  const calls: ConverseCall[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const call = { path: decodeURIComponent(request.url ?? ''), body: JSON.parse(body) };
      calls.push(call);
      const given = reply(call);
      if (given === 'never') return;
      response.writeHead(given.status ?? 200, {
        'content-type': 'application/json',
        ...(given.errorType ? { 'x-amzn-errortype': given.errorType } : {}),
      });
      response.end(typeof given.body === 'string' ? given.body : JSON.stringify(given.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export const converseReply = (text: string, stopReason = 'end_turn') => ({
  body: {
    output: { message: { role: 'assistant', content: [{ reasoningContent: { reasoningText: { text: 'hm', signature: 's' } } }, ...(text ? [{ text }] : [])] } },
    stopReason,
    usage: { inputTokens: 2, outputTokens: 7, totalTokens: 9, cacheReadInputTokens: 50, cacheWriteInputTokens: 100 },
  },
});
