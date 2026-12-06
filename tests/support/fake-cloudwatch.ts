import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

type Query = { logGroupName: string; filterPattern: string; startTime: number; nextToken?: string };

export async function fakeCloudWatchLogs(pages: (query: Query, call: number) => { spans: object[]; nextToken?: string }) {
  const queries: Query[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const query = JSON.parse(body) as Query;
      queries.push(query);
      const { spans, nextToken } = pages(query, queries.length);
      response.writeHead(200, { 'content-type': 'application/x-amz-json-1.1' });
      response.end(JSON.stringify({ events: spans.map((span) => ({ message: JSON.stringify(span) })), nextToken }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    queries,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
