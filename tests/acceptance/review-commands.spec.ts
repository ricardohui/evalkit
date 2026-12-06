import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { aLabel } from '../support/labels.ts';
import { judgedProject, judgedSuite } from '../support/judged-suite.ts';

const trace = { iterations: 2, steps: [
  { type: 'tool_call', tool: 'Skill', arguments: { skill: 'evalskill:unit-test' }, result: 'loaded' },
  { type: 'response', content: 'reading' },
  { type: 'tool_call', tool: 'Read', arguments: { file_path: 'a.ts' }, result: 'No such file', error: { message: 'No such file', origin: 'agent' } },
] };

function project(options = {}) {
  const built = judgedProject(judgedSuite({ caseIds: ['a', 'b'], ...options }));
  const trial = (caseId: string) => ({
    caseId, trial: 1, output: `<b>answer ${caseId}</b>`, latencyMs: 5, costUsd: 0.01,
    files: { 'a.spec.ts': 'test' }, trajectory: trace,
    judgements: [{ assessor: 'tone', outcome: 'fail', reason: 'SECRET VERDICT' }],
  });
  writeFileSync(join(built.cwd, 'results/run.json'), JSON.stringify({
    suiteId: 'judged', startedAt: '2026-12-04T00:00:00.000Z', target: { label: 'headlessAgent claude', model: 'm' },
    trials: [trial('a'), trial('b'), { caseId: 'a', trial: 2, error: 'timed out' }],
  }));
  const exportQueue = (...args: string[]) =>
    built.evalkit(['review', 'export', 'j.eval.ts', '--from', 'results/run.json', ...args]);
  const queuePath = () => {
    const folder = join(built.cwd, 'reviews/judged');
    return join(folder, readdirSync(folder).find((name) => !/\.jsonl?$/.test(name))!, 'queue.jsonl');
  };
  const queue = () => readFileSync(queuePath(), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const jsonl = (path: string) => readFileSync(join(built.cwd, path), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  const ingest = (events: object[]) => {
    writeFileSync(join(built.cwd, 'in.jsonl'), events.map((each) => JSON.stringify(each)).join('\n'));
    return built.evalkit(['labels', 'ingest', 'j.eval.ts', '--queue', queuePath(), 'in.jsonl']);
  };
  const labelFor = (item: { itemId: string; record: { recordId: string } }, overrides = {}) =>
    aLabel({ itemId: item.itemId, recordId: item.record.recordId, task: 'open_coding', failureMode: undefined, ...overrides });
  return { ...built, exportQueue, queuePath, queue, jsonl, ingest, labelFor };
}

describe('exporting a review queue', () => {
  it('REQ-199: writes one self-contained blind item per answered trial, without verdicts', () => {
    const { exportQueue, queue, queuePath } = project();

    const { status, stdout } = exportQueue('--task', 'open_coding');

    expect(status).toBe(0);
    expect(stdout).toContain('2 items');
    const item = queue().find((each) => each.record.caseId === 'a');
    expect(item).toMatchObject({
      schema: 'evalkit.review-item/v1', task: 'open_coding', blind: true, reason: 'failure', failureModes: [], prefill: [],
      case: { id: 'a', input: { userMessage: 'say a' } },
      record: {
        recordId: '2026-12-04T00:00:00.000Z/a/1', output: '<b>answer a</b>', artifacts: { files: { 'a.spec.ts': 'test' } },
        meta: { model: 'm', harness: 'headlessAgent claude', trial: 1, costUsd: 0.01, latencyMs: 5, turns: 2 },
      },
    });
    expect(item.record.steps.map((step: { kind: string }) => step.kind)).toEqual(
      ['message', 'skill_loaded', 'message', 'tool_call', 'tool_result']);
    expect(item.record.steps.at(-1)).toMatchObject({ name: 'Read', isError: true });
    expect(readFileSync(queuePath(), 'utf8')).not.toContain('SECRET VERDICT');
  });

  it("REQ-199: shows paths inside the agent's working folder as relative", () => {
    const { exportQueue, queue, cwd } = project();
    const path = join(cwd, 'results/run.json');
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll('"a.ts"', '"/private/var/T/evalkit-work-Ab1xYz/src/a.ts"'));

    exportQueue('--task', 'open_coding');

    expect(JSON.stringify(queue())).toContain('"file_path":"src/a.ts"');
    expect(JSON.stringify(queue())).not.toContain('evalkit-work');
  });

  it('REQ-199: carries the skill text when the target installs one', () => {
    const { exportQueue, queue, cwd } = project();
    mkdirSync(join(cwd, 'my-skill'));
    writeFileSync(join(cwd, 'my-skill/SKILL.md'), 'House rules');
    const path = join(cwd, 'j.eval.ts');
    writeFileSync(path, judgedSuite({ caseIds: ['a', 'b'] }).replace('target: ', "target: Object.assign({ skillDir: 'my-skill' }, ").replace("{ model: 'agent-model-1' }),", "{ model: 'agent-model-1' })),"));

    exportQueue('--task', 'open_coding');

    expect(queue()[0].record.artifacts.skill).toBe('House rules');
  });

  describe('choosing which traces to review', () => {
    // One failed trial, one the judge could not score, and ten that passed everything.
    const mixed = () => {
      const built = project();
      const trial = (number: number, outcome: string) =>
        ({ caseId: 'a', trial: number, output: 'x', judgements: [{ outcome }, { outcome: 'not_applicable' }] });
      writeFileSync(join(built.cwd, 'results/run.json'), JSON.stringify({
        suiteId: 'judged', startedAt: 't',
        trials: [trial(1, 'fail'), trial(2, 'error'), ...Array.from({ length: 10 }, (_, index) => trial(index + 3, 'pass'))],
      }));
      return built;
    };

    it('REQ-204: takes every failed trace and a few others at random', () => {
      const { exportQueue, queue } = mixed();

      const { stdout } = exportQueue('--task', 'open_coding');

      expect(queue().map((item) => item.reason).sort()).toEqual(['failure', 'failure', 'random']);
      expect(stdout).toContain('3 items');
      expect(stdout).toContain('9 passing traces left out');
    });

    it('REQ-204: takes everything when asked, and always for gold', () => {
      const all = mixed();
      all.exportQueue('--task', 'open_coding', '--select', 'all');
      const gold = mixed();
      gold.exportQueue('--task', 'gold', '--mode', 'rude');

      expect(all.queue()).toHaveLength(12);
      expect(gold.queue()).toHaveLength(12);
    });

    it.each([
      [['--task', 'open_coding', '--select', 'some'], 'usage'],
      [['--task', 'gold', '--mode', 'rude', '--select', 'failures'], 'gold queue takes every trace'],
    ])('REQ-204: refuses %j', (args, message) => {
      expect(mixed().exportQueue(...args).stderr).toContain(message);
    });
  });

  it('REQ-199: a gold queue carries the judged failure mode', () => {
    const { exportQueue, queue } = project({ assessor: "appliesTo: (c) => c.id === 'b'" });

    exportQueue('--task', 'gold', '--mode', 'rude');

    expect(queue()).toMatchObject([{ task: 'gold', record: { caseId: 'b' }, failureModes: [{ id: 'rude', fail: 'It insults' }] }]);
  });

  it.each([
    [['--task', 'gold'], '--mode'],
    [['--task', 'gold', '--mode', 'nope'], 'no judge assesses the failure mode nope'],
    [['--task', 'guess'], 'usage'],
  ])('REQ-199: refuses %j', (args, message) => {
    expect(project().exportQueue(...args).stderr).toContain(message);
  });
});

describe('ingesting labels', () => {
  it('REQ-201: merges open-coding labels once', () => {
    const { exportQueue, queue, ingest, labelFor, jsonl } = project();
    exportQueue('--task', 'open_coding');
    const events = [labelFor(queue()[0], { verdict: 'fail', note: 'missed the file' })];

    expect(ingest(events).stdout).toContain('1 labels merged');
    expect(ingest(events).stdout).toContain('0 labels merged');
    expect(jsonl('reviews/judged/labels.jsonl')).toMatchObject([{ note: 'missed the file' }]);
  });

  it('REQ-201: turns gold labels into the labels the judge is validated on', () => {
    const { exportQueue, queue, ingest, labelFor, jsonl } = project();
    exportQueue('--task', 'gold', '--mode', 'rude');

    ingest([labelFor(queue()[0], { task: 'gold', failureMode: 'rude' })]);

    expect(jsonl('judges/judged/rude.labels.jsonl')).toHaveLength(1);
    expect(jsonl('judges/judged/rude.records.jsonl')[0]).toMatchObject({
      recordId: queue()[0].record.recordId, request: `say ${queue()[0].record.caseId}`, files: { 'a.spec.ts': 'test' },
    });
  });

  it.each([
    [{ itemId: 'nope' }, 'unknown item nope'],
    [{ recordId: 'nope' }, 'does not match the item'],
    [{ task: 'gold' }, 'task'],
    [{ failureMode: 'nope' }, 'failure mode'],
    [{ aiAssisted: true }, 'AI-assisted'],
    [{ supersedes: 'nope' }, 'supersedes'],
    [{ verdict: 'maybe' }, 'line 2'],
  ])('REQ-201: merges nothing from a file with %j, naming the line', (broken, message) => {
    const { exportQueue, queue, ingest, labelFor, cwd } = project();
    exportQueue('--task', 'open_coding');

    const { stderr, status } = ingest([labelFor(queue()[0]), { ...labelFor(queue()[1]), ...broken }]);

    expect(status).toBe(2);
    expect(stderr).toContain(message);
    expect(stderr).toContain('line 2');
    expect(readdirSync(join(cwd, 'reviews/judged'))).not.toContain('labels.jsonl');
  });
});

describe('serving a review', () => {
  let stop = () => {};
  afterEach(() => stop());

  async function serving() {
    const built = project();
    built.exportQueue('--task', 'open_coding');
    const child = spawn(process.execPath,
      [resolve('src/cli/main.ts'), 'review', 'serve', built.queuePath(), '--annotator', 'sam', '--port', '0'], { cwd: built.cwd });
    stop = () => void child.kill();
    const url = await new Promise<string>((done, fail) => {
      let printed = '';
      child.stdout.on('data', (chunk) => {
        const found = /http:\/\/127\.0\.0\.1:\d+/.exec((printed += chunk));
        if (found) done(found[0]);
      });
      child.on('exit', () => fail(new Error(`server stopped: ${printed}`)));
    });
    const post = (event: object, headers: Record<string, string> = {}) =>
      fetch(`${url}/labels`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(event) });
    return { ...built, url, post };
  }

  it('REQ-200: serves the page and queue, and appends accepted labels beside the queue', async () => {
    const { url, post, queue, queuePath, labelFor } = await serving();

    const page = await fetch(url);
    const event = labelFor(queue()[0], { verdict: 'fail', note: 'n', firstFailureStep: 2 });
    const accepted = await post(event);
    const stored = await (await fetch(`${url}/labels`)).json();

    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('/app.js');
    expect(await (await fetch(`${url}/queue`)).json()).toHaveLength(2);
    expect(await (await fetch(`${url}/session`)).json()).toEqual({ annotator: 'sam' });
    expect(accepted.status).toBe(200);
    expect(stored).toEqual([event]);
    expect(readFileSync(queuePath().replace('queue.jsonl', 'labels.jsonl'), 'utf8')).toContain('"firstFailureStep":2');
  });

  it('REQ-200/201: rejects other origins and labels that break the rules', async () => {
    const { url, post, queue, labelFor } = await serving();
    const event = labelFor(queue()[0]);
    const withHost = await new Promise<number>((done) => {
      request(`${url}/queue`, { headers: { host: 'evil.example' } }, (response) => done(response.statusCode!)).end();
    });

    expect(withHost).toBe(403);
    expect((await post(event, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await post(event, { 'content-type': 'text/plain' })).status).toBe(415);
    expect((await post({ ...event, aiAssisted: true })).status).toBe(422);
    expect((await post({ ...event, annotator: 'kim' })).status).toBe(422);
    expect(await (await fetch(`${url}/labels`)).json()).toEqual([]);
  });

  const group = (recordIds: string[], overrides = {}) =>
    ({ id: 'no_reference', title: 'No reference number', fail: 'It is missing', pass: 'It is given', recordIds, ...overrides });

  it('REQ-203: keeps a draft of grouped notes and writes failure modes only on accept', async () => {
    const { url, post, queue, queuePath, labelFor } = await serving();
    await post(labelFor(queue()[0], { verdict: 'fail', note: 'no return id' }));
    await post(labelFor(queue()[1], { verdict: 'pass' }));
    const send = (path: string, document: object) =>
      fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(document) });
    const draft = { groups: [group([queue()[0].record.recordId], { fail: '' })] };
    const accepted = join(dirname(dirname(queuePath())), 'failure-modes.json');

    expect(await (await fetch(`${url}/notes`)).json()).toEqual([
      { recordId: queue()[0].record.recordId, caseId: queue()[0].record.caseId, note: 'no return id' },
    ]);
    expect((await fetch(`${url}/groups`)).status).toBe(200);
    expect((await send('/taxonomy', draft)).status).toBe(200);
    expect(await (await fetch(`${url}/taxonomy`)).json()).toEqual(draft);
    expect(existsSync(accepted)).toBe(false);
    const refused = await send('/accept', draft);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain('no_reference needs a Fail definition');
    expect((await send('/accept', { groups: [group([queue()[0].record.recordId])] })).status).toBe(200);
    expect(JSON.parse(readFileSync(accepted, 'utf8'))).toMatchObject({
      reviewed: 2,
      failureModes: [{ id: 'no_reference', fail: 'It is missing', status: 'candidate', count: 1, exampleRecordIds: [queue()[0].record.recordId] }],
    });
  });

  it.each([
    [[{ id: 'Bad Id' }], 'snake_case'],
    [[{}, {}], 'two groups have the id no_reference'],
    [[{ recordIds: [] }], 'has no notes'],
    [[{ recordIds: ['nope'] }], 'not a failed trace'],
  ])('REQ-203: refuses to accept %j', async (groups, message) => {
    const { url, post, queue, labelFor } = await serving();
    await post(labelFor(queue()[0], { verdict: 'fail' }));

    const response = await fetch(`${url}/accept`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ groups: groups.map((each) => group([queue()[0].record.recordId], each)) }),
    });

    expect(response.status).toBe(422);
    expect(await response.text()).toContain(message);
  });
});
