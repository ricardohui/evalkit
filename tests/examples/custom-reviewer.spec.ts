import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';
import { aForeignItem } from '../support/review-items.ts';

const reviewer = resolve('examples/custom-reviewer/web-reviewer.ts');

const running: ChildProcess[] = [];
afterEach(() => running.splice(0).forEach((child) => child.kill()));

const second = aForeignItem({ itemId: 'q1-2', record: { ...aForeignItem().record, recordId: 'r1/deploy/2' } });

async function aReviewerOver(items: object[]) {
  const folder = temporaryDirectory();
  const queue = join(folder, 'queue.jsonl');
  const labels = join(folder, 'labels.jsonl');
  writeFileSync(queue, items.map((item) => `${JSON.stringify(item)}\n`).join(''));
  const child = spawn(process.execPath, [reviewer, queue, labels, '--annotator', 'kim', '--port', '0']);
  running.push(child);
  const address = await new Promise<string>((found, failed) => {
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(output);
      if (match) found(match[0]);
    });
    child.on('close', () => failed(new Error(`the reviewer stopped: ${output}`)));
  });
  const call = (method: string, path: string, body?: object, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string }>((done, failed) => {
      const sent = request(`${address}${path}`, { method, headers: { 'content-type': 'application/json', ...headers } }, (response) => {
        let text = '';
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => done({ status: response.statusCode!, body: text }));
      });
      sent.on('error', failed);
      sent.end(body ? JSON.stringify(body) : undefined);
    });
  const written = () => readFileSync(labels, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { call, written, check: () => harness(['review', 'check', queue, labels]) };
}

describe('REQ-214: a custom reviewer that is a web page', () => {
  it('serves a page, and the items still to review for the annotator', async () => {
    const { call } = await aReviewerOver([aForeignItem(), second]);

    const page = await call('GET', '/');
    const items = JSON.parse((await call('GET', '/items')).body);

    expect(page.status).toBe(200);
    expect(page.body).toContain('<title>');
    expect(items).toMatchObject({ annotator: 'kim', items: [{ itemId: 'q1-1' }, { itemId: 'q1-2' }], labelled: [] });
  });

  it('writes labels the harness accepts, built by the server so a page cannot forge who labelled', async () => {
    const { call, written, check } = await aReviewerOver([aForeignItem(), second]);

    await call('POST', '/labels', { itemId: 'q1-1', verdict: 'fail', note: 'it never asked about the region', firstFailureStep: 1 });
    await call('POST', '/labels', { itemId: 'q1-2', verdict: 'pass', annotator: 'someone-else', aiAssisted: true });

    expect(written()).toMatchObject([
      { schema: 'evalkit.label/v1', itemId: 'q1-1', recordId: 'r1/deploy/1', verdict: 'fail', note: 'it never asked about the region', firstFailureStep: 1, annotator: 'kim', aiAssisted: false, tool: { name: 'web-reviewer' } },
      { itemId: 'q1-2', verdict: 'pass', annotator: 'kim', aiAssisted: false },
    ]);
    expect(check().stdout).toContain('2 items and 2 labels follow the protocol');
  });

  it('turns a second answer into a correction that supersedes the first', async () => {
    const { call, written, check } = await aReviewerOver([aForeignItem()]);

    await call('POST', '/labels', { itemId: 'q1-1', verdict: 'pass' });
    await call('POST', '/labels', { itemId: 'q1-1', verdict: 'fail', note: 'on a second look it did not ask' });

    const [first, correction] = written();
    expect(correction.supersedes).toBe(first.labelId);
    expect(check().status).toBe(0);
  });

  it('names the failure mode when a gold item asks about one', async () => {
    const gold = aForeignItem({ task: 'gold', blind: true, failureModes: [{ id: 'wrong_cloud', title: 'Wrong cloud' }] });
    const { call, written, check } = await aReviewerOver([gold]);

    await call('POST', '/labels', { itemId: 'q1-1', verdict: 'fail', note: 'chose GCP' });

    expect(written()[0]).toMatchObject({ task: 'gold', failureMode: 'wrong_cloud' });
    expect(check().status).toBe(0);
  });

  it('refuses an unknown item, a bad verdict and a step that does not exist, and writes nothing', async () => {
    const { call } = await aReviewerOver([aForeignItem()]);

    const unknown = await call('POST', '/labels', { itemId: 'nope', verdict: 'pass' });
    const verdict = await call('POST', '/labels', { itemId: 'q1-1', verdict: 'great' });
    const step = await call('POST', '/labels', { itemId: 'q1-1', verdict: 'fail', firstFailureStep: 99 });

    expect([unknown.status, verdict.status, step.status]).toEqual([400, 400, 400]);
    expect(JSON.parse((await call('GET', '/items')).body).labelled).toEqual([]);
  });

  it('only answers requests addressed to this computer, so another website cannot drive it', async () => {
    const { call } = await aReviewerOver([aForeignItem()]);

    const rebinding = await call('GET', '/items', undefined, { host: 'evil.example:80' });
    const foreign = await call('POST', '/labels', { itemId: 'q1-1', verdict: 'pass' }, { origin: 'https://evil.example' });

    expect([rebinding.status, foreign.status]).toEqual([403, 403]);
  });

  it('draws traces as text, never as HTML', async () => {
    const { call } = await aReviewerOver([aForeignItem()]);

    const page = (await call('GET', '/')).body;

    expect(page).not.toContain('innerHTML');
  });

  it('keeps a typed note when the reviewer then clicks the step where it went wrong', async () => {
    const { call } = await aReviewerOver([aForeignItem()]);

    const page = (await call('GET', '/')).body;

    expect(page).toContain("note.oninput = function () { draft = note.value; }");
    expect(page).toContain('note.value = draft');
  });
});
