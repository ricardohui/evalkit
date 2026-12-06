// A reviewer page for one queue, on this computer only.
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { failure, success, type Result } from '../../result.ts';
import { appendLine, labelSchema, readLabels } from '../validation/labels.ts';
import { GROUPS_PAGE, GROUPS_SCRIPT } from './groups-page.ts';
import { PAGE, SCRIPT, STYLE } from './page.ts';
import type { ReviewItem } from './protocol.ts';
import { labelProblem } from './rules.ts';
import { accepted, acceptProblems, draftSchema, failedNotes, type Draft } from './taxonomy.ts';

const HOST = '127.0.0.1';
const LARGEST_BODY = 64 * 1024;
const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

export type ReviewServer = {
  readonly items: readonly ReviewItem[];
  readonly labelsPath: string;
  readonly annotator: string;
  readonly port: number;
};

export async function serveReview({ items, labelsPath, annotator, port }: ReviewServer): Promise<Result<string, string>> {
  const byId = new Map(items.map((item) => [item.itemId, item]));
  let origins: string[] = [];
  const draftPath = join(dirname(labelsPath), 'taxonomy.draft.json');
  // Beside the queues of the Suite, as it outlives any one of them.
  const modesPath = join(dirname(dirname(labelsPath)), 'failure-modes.json');
  // One write at a time, so a correction is checked against what is already stored.
  let writing: Promise<unknown> = Promise.resolve();

  const send = (response: ServerResponse, status: number, body: string, type = 'text/plain') => {
    response.writeHead(status, {
      'content-type': `${type}; charset=utf-8`,
      'content-security-policy': POLICY,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
    response.end(body);
  };
  const json = (response: ServerResponse, document: unknown) => send(response, 200, JSON.stringify(document), 'application/json');

  async function accept(body: string, response: ServerResponse) {
    let document: unknown;
    try {
      document = JSON.parse(body);
    } catch {
      return send(response, 422, 'not JSON');
    }
    const event = labelSchema.safeParse(document);
    if (!event.success) return send(response, 422, event.error.message);
    if (event.data.annotator !== annotator) return send(response, 422, `this review is for ${annotator}`);
    const earlier = await readLabels(labelsPath);
    if (!earlier.ok) return send(response, 500, earlier.error);
    const problem = labelProblem(event.data, { items: byId, earlier: earlier.value });
    if (problem) return send(response, 422, problem);
    if (!earlier.value.some((each) => each.labelId === event.data.labelId)) await appendLine(labelsPath, event.data);
    return json(response, event.data);
  }

  async function readDraft(): Promise<Draft> {
    try {
      return draftSchema.parse(JSON.parse(await readFile(draftPath, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { groups: [] };
      throw error;
    }
  }

  async function takeDraft(body: string, response: ServerResponse, accept: boolean) {
    let draft: Draft;
    try {
      draft = draftSchema.parse(JSON.parse(body));
    } catch (error) {
      return send(response, 422, (error as Error).message);
    }
    await writeFile(draftPath, `${JSON.stringify(draft, null, 2)}\n`);
    if (!accept) return json(response, draft);
    const stored = await readLabels(labelsPath);
    if (!stored.ok) return send(response, 500, stored.error);
    const notes = failedNotes(stored.value, items);
    const problems = acceptProblems(draft, notes);
    if (problems.length) return send(response, 422, problems.join('\n'));
    const reviewed = new Set(stored.value.map((each) => each.recordId)).size;
    await writeFile(modesPath, `${JSON.stringify(accepted(draft, reviewed), null, 2)}\n`);
    return send(response, 200, `accepted ${draft.groups.length} failure modes in ${modesPath}`);
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const { method, url, headers } = request;
    // A page on another site must not be able to read traces or write labels.
    const foreign = !origins.includes(`http://${headers.host}`) || (headers.origin && !origins.includes(headers.origin));
    if (foreign) return send(response, 403, 'forbidden');
    if (method === 'GET') {
      if (url === '/') return send(response, 200, PAGE, 'text/html');
      if (url === '/app.js') return send(response, 200, SCRIPT, 'text/javascript');
      if (url === '/app.css') return send(response, 200, STYLE, 'text/css');
      if (url === '/queue') return json(response, items);
      if (url === '/groups') return send(response, 200, GROUPS_PAGE, 'text/html');
      if (url === '/groups.js') return send(response, 200, GROUPS_SCRIPT, 'text/javascript');
      if (url === '/taxonomy') return json(response, await readDraft());
      if (url === '/notes') {
        const stored = await readLabels(labelsPath);
        if (!stored.ok) return send(response, 500, stored.error);
        return json(response, failedNotes(stored.value.filter((each) => each.annotator === annotator), items));
      }
      if (url === '/session') return json(response, { annotator });
      if (url === '/labels') {
        const stored = await readLabels(labelsPath);
        return stored.ok ? json(response, stored.value.filter((each) => each.annotator === annotator)) : send(response, 500, stored.error);
      }
    }
    if (method === 'POST' && (url === '/labels' || url === '/taxonomy' || url === '/accept')) {
      if (!headers['content-type']?.startsWith('application/json')) return send(response, 415, 'send application/json');
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > LARGEST_BODY) return send(response, 413, 'too large');
      }
      const take = () => (url === '/labels' ? accept(body, response) : takeDraft(body, response, url === '/accept'));
      writing = writing.then(take).catch((error) => send(response, 500, String(error)));
      return writing;
    }
    return send(response, 404, 'not found');
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => send(response, 500, String(error)));
  });
  return new Promise((done) => {
    server.once('error', (error) => done(failure(`cannot listen on port ${port}: ${error.message}`)));
    server.listen(port, HOST, () => {
      const { port: bound } = server.address() as AddressInfo;
      origins = [`http://${HOST}:${bound}`, `http://localhost:${bound}`];
      done(success(origins[0]!));
    });
  });
}
