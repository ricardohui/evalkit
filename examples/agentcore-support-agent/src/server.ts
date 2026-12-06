import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { z } from 'zod';

export type Agent = (request: { prompt: string; sessionId: string }) => Promise<string>;

const SESSION_HEADER = 'x-amzn-bedrock-agentcore-runtime-session-id';
const invocationSchema = z.object({ prompt: z.string().min(1) });

export function agentServer(agent: Agent): Server {
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/ping') return send(response, 200, { status: 'Healthy' });
    if (request.method !== 'POST' || request.url !== '/invocations') return send(response, 404, { error: 'not found' });

    const invocation = invocationSchema.safeParse(parseJson(await bodyOf(request)));
    if (!invocation.success) return send(response, 400, { error: 'send {"prompt": "<text>"}' });
    try {
      const sessionId = String(request.headers[SESSION_HEADER] ?? 'local');
      send(response, 200, { output: await agent({ prompt: invocation.data.prompt, sessionId }) });
    } catch (error) {
      console.error(error);
      send(response, 500, { error: 'the agent failed' });
    }
  });
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function send(response: ServerResponse, status: number, body: object) {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}
