// The built-in reviewer. Trace content is only ever set as text, never parsed as HTML.
export const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>evalkit review</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header>
  <strong id="position"></strong>
  <span id="progress"></span>
  <span id="task"></span>
  <a href="/groups">Group notes</a>
</header>
<section id="mode" hidden></section>
<main id="item"></main>
<footer>
  <div id="state" role="status"></div>
  <textarea id="note" rows="2" placeholder="What went wrong first? Enter saves and moves on; Esc leaves the box."></textarea>
  <div>
    <button data-key="p">P pass</button>
    <button data-key="f">F fail</button>
    <button data-key="d">D defer</button>
    <button data-key="n">N next</button>
    <button data-key="b">B back</button>
    <span id="step"></span>
  </div>
</footer>
<script src="/app.js" defer></script>
</body>
</html>
`;

export const STYLE = `
:root { color-scheme: light dark; --line: #8884; --bad: #c0392b; --good: #1e8449; --pick: #2980b9; }
body { margin: 0; font: 15px/1.5 system-ui, sans-serif; display: flex; flex-direction: column; height: 100vh; }
header, footer, #mode { padding: .6rem 1rem; border-bottom: 1px solid var(--line); }
header { display: flex; gap: 1.5rem; }
footer { border-top: 1px solid var(--line); border-bottom: 0; }
main { flex: 1; overflow: auto; padding: 0 1rem 1rem; }
h2 { font-size: .8rem; text-transform: uppercase; letter-spacing: .05em; opacity: .7; margin: 1rem 0 .3rem; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: .3rem 0; font: 13px/1.45 ui-monospace, monospace; }
.step { border: 1px solid var(--line); border-radius: 6px; padding: .3rem .6rem; margin: .3rem 0; cursor: pointer; }
.step.chosen { border-color: var(--pick); box-shadow: 0 0 0 2px var(--pick); }
.step.error summary, .error { color: var(--bad); }
textarea { width: 100%; box-sizing: border-box; font: inherit; margin: .4rem 0; }
button { font: inherit; margin-right: .3rem; }
#state.pass { color: var(--good); }
#state.fail { color: var(--bad); }
.board { display: flex; gap: 1rem; align-items: flex-start; }
#groups { display: flex; gap: 1rem; align-items: flex-start; }
.column { width: 18rem; flex: none; border: 1px solid var(--line); border-radius: 8px; padding: .6rem; }
.column input { width: 100%; box-sizing: border-box; font: inherit; margin-bottom: .3rem; }
.column select { max-width: 100%; font: inherit; margin-right: .3rem; }
#state { white-space: pre-wrap; }
`;

export const SCRIPT = String.raw`
const byId = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const asText = (value) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));

let items = [];
let annotator = '';
let index = 0;
let chosenStep;
const current = new Map();

const item = () => items[index];
const labelOf = (each) => current.get(each.record.recordId);

function stepNode(step, number) {
  const node = el('div', undefined, 'step');
  node.dataset.step = number;
  if (step.kind === 'message') node.append(el('strong', step.role), el('pre', step.content));
  else if (step.kind === 'skill_loaded') node.append(el('strong', 'skill loaded: ' + step.name));
  else if (step.kind === 'question') {
    const options = (step.options || []).map((option) => option.label + ' (' + option.id + ')').join(', ');
    node.append(el('strong', 'question to the user'), el('pre', step.content + (options ? '\n' + options : '')));
  } else if (step.kind === 'answer') {
    node.append(el('strong', 'answer from the user'), el('pre', step.content + (step.optionId ? ' (' + step.optionId + ')' : '')));
  }
  else {
    const details = el('details');
    const body = step.kind === 'tool_call' ? step.input : step.output;
    const head = (step.kind === 'tool_call' ? 'call ' : step.isError ? 'failed ' : 'result ') + step.name;
    const hint = body && typeof body === 'object' ? body.file_path || body.pattern || '' : '';
    details.append(el('summary', head + ' ' + hint), el('pre', asText(body)));
    node.append(details);
    if (step.isError) node.classList.add('error');
  }
  node.addEventListener('click', () => chooseStep(number));
  return node;
}

function chooseStep(number) {
  chosenStep = chosenStep === number ? undefined : number;
  showStep();
  saveChanges();
}

function showStep() {
  for (const node of document.querySelectorAll('.step')) {
    node.classList.toggle('chosen', Number(node.dataset.step) === chosenStep);
  }
  byId('step').textContent = chosenStep === undefined ? 'click a step to mark the first failure' : 'first failing step: ' + (chosenStep + 1);
}

const section = (title, ...nodes) => [el('h2', title), ...nodes];

function render() {
  const { record, failureModes, task } = item();
  const label = labelOf(item());
  const labels = items.map(labelOf).filter(Boolean);
  byId('position').textContent = (index + 1) + ' / ' + items.length;
  byId('progress').textContent = 'labelled ' + labels.length + ', fail notes ' + labels.filter((each) => each.verdict === 'fail' && each.note).length;
  byId('task').textContent = task.replace('_', ' ') + (item().blind ? ' (blind)' : '') + ' - ' + annotator;

  const mode = byId('mode');
  mode.hidden = failureModes.length === 0;
  mode.replaceChildren(...failureModes.flatMap((each) => [
    el('strong', each.title || each.id), el('div', 'Fail: ' + each.fail), el('div', 'Pass: ' + each.pass),
  ]));

  // Artifacts with a view of their own; anything else, or an unexpected shape, is shown as text.
  const isText = (value) => typeof value === 'string';
  const views = {
    files: (value) => value && typeof value === 'object' && Object.values(value).every(isText),
    contexts: (value) => Array.isArray(value) && value.every(isText),
    skill: isText,
  };
  const viewed = (name) => (views[name] && views[name](record.artifacts[name]) ? record.artifacts[name] : undefined);
  const others = Object.entries(record.artifacts).filter(([name]) => viewed(name) === undefined);
  const written = viewed('files');
  const files = Object.entries(written || {});
  const contexts = viewed('contexts') || [];
  const reference = item().case && item().case.reference;
  const skill = viewed('skill');
  const missing = skill !== undefined && !record.steps.some((step) => step.kind === 'skill_loaded');
  const rules = el('details');
  if (skill !== undefined) rules.append(el('summary', 'SKILL.md under test'), el('pre', skill));
  byId('item').replaceChildren(
    ...(skill === undefined ? [] : [rules]),
    ...(missing ? [el('p', 'No skill was loaded.', 'error')] : []),
    ...section('Trace - ' + record.caseId + ', trial ' + record.meta.trial, ...record.steps.map(stepNode)),
    ...section('Final answer', el('pre', record.output)),
    ...(reference === undefined ? [] : section('Reference', el('pre', asText(reference)))),
    ...(contexts.length ? section('Passages', el('pre', contexts.join('\n\n'))) : []),
    ...(written
      ? section('Files written or changed', ...(files.length
        ? files.flatMap(([path, content]) => [el('strong', path), el('pre', content)])
        : [el('p', 'No file was written.')]))
      : []),
    ...others.flatMap(([name, value]) => section(name, el('pre', asText(value)))),
  );
  byId('item').scrollTop = 0;
  byId('note').value = label ? label.note : '';
  const state = byId('state');
  state.textContent = label ? 'labelled: ' + label.verdict : 'not labelled';
  state.className = label ? label.verdict : '';
  chosenStep = label ? label.firstFailureStep : undefined;
  showStep();
}

// One save at a time, so two corrections never supersede the same label.
let saving = Promise.resolve();
function save(verdict) {
  const given = { shown: item(), note: byId('note').value.trim(), step: chosenStep };
  const next = saving.then(() => send(verdict, given));
  saving = next.catch(() => false);
  return next;
}

async function send(verdict, { shown, note, step }) {
  const previous = labelOf(shown);
  const event = {
    schema: 'evalkit.label/v1',
    labelId: crypto.randomUUID(),
    itemId: shown.itemId,
    recordId: shown.record.recordId,
    task: shown.task,
    ...(shown.task === 'gold' ? { failureMode: shown.failureModes[0].id } : {}),
    verdict,
    note,
    ...(verdict === 'fail' && step !== undefined ? { firstFailureStep: step } : {}),
    annotator,
    aiAssisted: false,
    tool: { name: 'evalkit review', version: '1' },
    ...(previous ? { supersedes: previous.labelId } : {}),
    createdAt: new Date().toISOString(),
  };
  const response = await fetch('/labels', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) });
  if (!response.ok) {
    byId('state').textContent = 'NOT SAVED: ' + (await response.text());
    byId('state').className = 'fail';
    return false;
  }
  current.set(event.recordId, event);
  return true;
}

const move = (by) => {
  index = Math.min(items.length - 1, Math.max(0, index + by));
  render();
};

let busy = false;
async function act(key) {
  if (busy) return;
  busy = true;
  try {
    if (key === 'n') move(1);
    else if (key === 'b') move(-1);
    else if (key === 'p' || key === 'd') {
      if (await save(key === 'p' ? 'pass' : 'defer')) move(1);
    } else if (key === 'f') {
      if (await save('fail')) {
        render();
        byId('note').focus();
      }
    }
  } finally {
    busy = false;
  }
}

// A changed note or failing step is a correction of the label it belongs to.
async function saveChanges() {
  await saving;
  const label = labelOf(item());
  if (!label) return true;
  const unchanged = byId('note').value.trim() === label.note
    && (label.verdict !== 'fail' || chosenStep === label.firstFailureStep);
  return unchanged || save(label.verdict);
}

byId('note').addEventListener('keydown', async (event) => {
  if (event.key === 'Escape') byId('note').blur();
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (labelOf(item()) && (await saveChanges())) {
      byId('note').blur();
      move(1);
    }
  }
});

document.addEventListener('keydown', (event) => {
  if (event.target === byId('note') || event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if ('pfdnb'.includes(key) && key.length === 1) {
    event.preventDefault();
    act(key);
  }
});

for (const button of document.querySelectorAll('button')) {
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', async () => {
    if (document.activeElement === byId('note')) {
      await saveChanges();
      byId('note').blur();
    }
    act(button.dataset.key);
  });
}

byId('note').addEventListener('change', async () => {
  const saved = await saveChanges();
  const label = labelOf(item());
  if (saved && label) byId('state').textContent = 'saved: ' + label.verdict;
});

(async () => {
  const [queue, session, labels] = await Promise.all(['/queue', '/session', '/labels'].map((path) => fetch(path).then((each) => each.json())));
  items = queue;
  annotator = session.annotator;
  const superseded = new Set(labels.map((each) => each.supersedes));
  for (const label of labels.filter((each) => !superseded.has(each.labelId))) current.set(label.recordId, label);
  index = Math.max(0, items.findIndex((each) => !labelOf(each)));
  render();
})();
`;
