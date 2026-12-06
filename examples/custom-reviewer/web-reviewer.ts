// A review web page written only against the protocol: it reads evalkit.review-item/v1 lines and
// appends evalkit.label/v1 lines. It imports nothing from evalkit, as your own tool would not.
//
//   node web-reviewer.ts <queue.jsonl> <labels.jsonl> --annotator <name> [--port 4180]
//
// Open the address it prints. Then: evalkit review check <queue.jsonl> <labels.jsonl>
//
// The server builds every label, so a page cannot claim to be another annotator or an AI-assisted
// label. It answers only requests addressed to this computer.
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Step = { kind: string; [field: string]: unknown };
type Item = {
  itemId: string;
  task: 'open_coding' | 'apply_modes' | 'gold';
  record: { recordId: string; output: string; steps: Step[]; artifacts: Record<string, unknown> };
  case?: { input: unknown };
  failureModes?: { id: string; title?: string; fail?: string; pass?: string }[];
};
type Label = { labelId: string; itemId: string; annotator: string; verdict: string };

const TOOL = { name: 'web-reviewer', version: '1' };
const VERDICTS = ['pass', 'fail', 'defer'];
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
const MAX_BODY_BYTES = 100_000;
const DEFAULT_PORT = 4180;

const [queuePath, labelsPath, annotatorFlag, annotator, portFlag, portValue] = process.argv.slice(2);
if (!queuePath || !labelsPath || annotatorFlag !== '--annotator' || !annotator) {
  console.error('usage: web-reviewer.ts <queue.jsonl> <labels.jsonl> --annotator <name> [--port <n>]');
  process.exit(2);
}
const port = portFlag === '--port' ? Number(portValue) : DEFAULT_PORT;

const readLines = <Line>(path: string): Line[] =>
  existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];

const items = readLines<Item>(queuePath);
const labelsOf = (): Label[] => readLines<Label>(labelsPath).filter((label) => label.annotator === annotator);

const send = (response: ServerResponse, status: number, body: string, type = 'application/json') => {
  response.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  response.end(body);
};

const readBody = (request: IncomingMessage): Promise<string | undefined> =>
  new Promise((done) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > MAX_BODY_BYTES) {
        request.destroy();
        done(undefined);
      }
    });
    request.on('end', () => done(body));
  });

function labelFrom(given: Record<string, unknown>): { label: object } | { problem: string } {
  const item = items.find(({ itemId }) => itemId === given['itemId']);
  if (!item) return { problem: 'unknown item' };
  const verdict = String(given['verdict']);
  if (!VERDICTS.includes(verdict)) return { problem: 'verdict must be pass, fail or defer' };
  const step = given['firstFailureStep'];
  if (step !== undefined && (!Number.isInteger(step) || (step as number) < 0 || (step as number) >= item.record.steps.length)) {
    return { problem: 'firstFailureStep is not a step of this trace' };
  }
  // Answering again is a correction: it supersedes this annotator's latest label of the item.
  const earlier = labelsOf().filter(({ itemId }) => itemId === item.itemId).at(-1);
  return {
    label: {
      schema: 'evalkit.label/v1',
      labelId: randomUUID(),
      itemId: item.itemId,
      recordId: item.record.recordId,
      task: item.task,
      ...(item.task === 'gold' ? { failureMode: item.failureModes?.[0]?.id } : {}),
      verdict,
      note: typeof given['note'] === 'string' ? given['note'] : '',
      ...(step === undefined ? {} : { firstFailureStep: step }),
      annotator,
      aiAssisted: false,
      tool: TOOL,
      ...(earlier ? { supersedes: earlier.labelId } : {}),
      createdAt: new Date().toISOString(),
    },
  };
}

const server = createServer(async (request, response) => {
  const host = request.headers.host ?? '';
  const origin = request.headers.origin;
  if (!LOCAL_HOST.test(host) || (origin !== undefined && origin !== `http://${host}`)) {
    return send(response, 403, '{"error":"not addressed to this computer"}');
  }
  if (request.method === 'GET' && request.url === '/') return send(response, 200, PAGE, 'text/html');
  if (request.method === 'GET' && request.url === '/items') {
    return send(response, 200, JSON.stringify({ annotator, items, labelled: [...new Set(labelsOf().map(({ itemId }) => itemId))] }));
  }
  if (request.method === 'POST' && request.url === '/labels') {
    const body = await readBody(request);
    let given: unknown;
    try {
      given = JSON.parse(body ?? '');
    } catch {
      return send(response, 400, '{"error":"not JSON"}');
    }
    const made = labelFrom((given ?? {}) as Record<string, unknown>);
    if ('problem' in made) return send(response, 400, JSON.stringify({ error: made.problem }));
    appendFileSync(labelsPath, `${JSON.stringify(made.label)}\n`);
    return send(response, 200, '{"ok":true}');
  }
  return send(response, 404, '{"error":"not found"}');
});

server.listen(port, '127.0.0.1', () => {
  console.log(`reviewing ${items.length} items as ${annotator}: http://127.0.0.1:${(server.address() as AddressInfo).port}`);
});

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Review traces</title>
<style>
body { font: 15px system-ui, sans-serif; max-width: 860px; margin: 1.5rem auto; padding: 0 1rem; color: #1b1f24; }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #d0d7de; padding-bottom: .5rem; }
.step { margin: .4rem 0; padding: .5rem .7rem; border-radius: 8px; border: 1px solid #d0d7de; cursor: pointer; white-space: pre-wrap; }
.step.user { background: #ddf4ff; } .step.assistant { background: #f6f8fa; } .step.tool { background: #fff8c5; font-family: ui-monospace, monospace; font-size: 13px; }
.step.error { border-color: #cf222e; color: #cf222e; } .step.marked { outline: 3px solid #bf3989; }
.who { font-size: 12px; font-weight: 600; opacity: .7; }
.final { margin: 1rem 0; padding: .7rem; border-left: 4px solid #1b1f24; background: #f6f8fa; white-space: pre-wrap; }
pre.artifact { background: #f6f8fa; padding: .6rem; overflow: auto; max-height: 14rem; }
button { font: inherit; padding: .45rem 1rem; margin-right: .4rem; border-radius: 6px; border: 1px solid #d0d7de; background: #fff; cursor: pointer; }
button.pass { background: #dafbe1; } button.fail { background: #ffebe9; } button.defer { background: #fff8c5; }
textarea { width: 100%; min-height: 4rem; font: inherit; margin: .5rem 0; box-sizing: border-box; }
#message { color: #cf222e; min-height: 1.2rem; } .hint { color: #57606a; font-size: 13px; }
</style></head>
<body>
<header><h1 style="font-size:1.1rem;margin:0">Review traces</h1><span id="progress"></span></header>
<main id="item"></main>
<script>
var state, index = 0, firstStep, failing = false, draft = '';
function el(tag, text, cls) { var n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (cls) n.className = cls; return n; }
function show(value) { return typeof value === 'string' ? value : JSON.stringify(value, null, 1); }
function stepNode(step, i) {
  var node, label;
  if (step.kind === 'message') { node = el('div', undefined, 'step ' + step.role); node.append(el('div', step.role, 'who'), el('div', step.content)); }
  else if (step.kind === 'tool_call') { node = el('div', undefined, 'step tool'); node.append(el('div', 'call ' + step.name, 'who'), el('div', show(step.input))); }
  else if (step.kind === 'tool_result') { node = el('div', undefined, 'step tool' + (step.isError ? ' error' : '')); label = (step.isError ? 'failed ' : 'result ') + step.name; node.append(el('div', label, 'who'), el('div', show(step.output))); }
  else if (step.kind === 'question') { node = el('div', undefined, 'step assistant'); node.append(el('div', 'asks the user', 'who'), el('div', step.content)); }
  else if (step.kind === 'answer') { node = el('div', undefined, 'step user'); node.append(el('div', 'answers', 'who'), el('div', step.content)); }
  else { node = el('div', show(step), 'step tool'); }
  node.onclick = function () { if (!failing) return; firstStep = i; render(); };
  if (firstStep === i) node.classList.add('marked');
  return node;
}
function render() {
  var item = state.items[index], main = document.getElementById('item'), note, steps;
  main.replaceChildren();
  document.getElementById('progress').textContent = 'as ' + state.annotator + ': ' + (index + 1) + ' of ' + state.items.length + ', ' + state.labelled.length + ' labelled';
  if (!item) { main.append(el('p', 'Nothing to review.')); return; }
  if (item.case && item.case.input) main.append(el('p', 'Task: ' + show(item.case.input)));
  if (item.task === 'gold' && item.failureModes && item.failureModes[0]) {
    var mode = item.failureModes[0];
    main.append(el('p', 'Judge only: ' + (mode.title || mode.id) + (mode.fail ? ' | Fail: ' + mode.fail : '') + (mode.pass ? ' | Pass: ' + mode.pass : '')));
  }
  steps = el('div'); item.record.steps.forEach(function (step, i) { steps.append(stepNode(step, i)); }); main.append(steps);
  main.append(el('div', item.record.output, 'final'));
  Object.keys(item.record.artifacts || {}).forEach(function (name) { main.append(el('div', name, 'who'), el('pre', show(item.record.artifacts[name]), 'artifact')); });
  note = el('textarea'); note.id = 'note'; note.placeholder = 'What went wrong first? Then click the step where it began.';
  note.hidden = !failing; note.value = draft; note.oninput = function () { draft = note.value; };
  var pass = el('button', 'Pass', 'pass'), fail = el('button', failing ? 'Save as fail' : 'Fail', 'fail'), defer = el('button', 'Defer', 'defer');
  pass.onclick = function () { save('pass'); }; defer.onclick = function () { save('defer'); };
  fail.onclick = function () { if (!failing) { failing = true; render(); document.getElementById('note').focus(); } else save('fail'); };
  main.append(note, pass, fail, defer, el('p', '', 'hint'), el('div', '', 'message'));
  main.lastChild.id = 'message';
  var nav = el('p', undefined, 'hint'), back = el('button', 'Back'), next = el('button', 'Next');
  back.onclick = function () { go(-1); }; next.onclick = function () { go(1); }; nav.append(back, next); main.append(nav);
}
function go(by) { index = Math.max(0, Math.min(state.items.length - 1, index + by)); failing = false; firstStep = undefined; draft = ''; render(); }
async function save(verdict) {
  var item = state.items[index], note = document.getElementById('note').value.trim(), message = document.getElementById('message'), body;
  if (verdict === 'fail' && !note) { message.textContent = 'Say what went wrong first.'; return; }
  body = { itemId: item.itemId, verdict: verdict, note: note };
  if (verdict === 'fail' && firstStep !== undefined) body.firstFailureStep = firstStep;
  var res = await fetch('/labels', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) { message.textContent = 'Not saved: ' + (await res.json()).error; return; }
  if (state.labelled.indexOf(item.itemId) < 0) state.labelled.push(item.itemId);
  go(index < state.items.length - 1 ? 1 : 0);
}
(async function () {
  state = await (await fetch('/items')).json();
  index = Math.max(0, state.items.findIndex(function (it) { return state.labelled.indexOf(it.itemId) < 0; }));
  render();
})();
</script></body></html>`;
