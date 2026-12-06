// The grouping page. Notes are only ever set as text, never parsed as HTML.
export const GROUPS_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>evalkit failure modes</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<header>
  <a href="/">Back to traces</a>
  <span id="counts"></span>
  <button id="add">New group</button>
  <button id="accept">Accept as failure modes</button>
</header>
<div id="state" role="status"></div>
<main class="board">
  <section class="column" data-group=""><h2>Not grouped</h2><div id="loose"></div></section>
  <div id="groups"></div>
</main>
<script src="/groups.js" defer></script>
</body>
</html>
`;

export const GROUPS_SCRIPT = String.raw`
const byId = (id) => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
let notes = [];
let draft = { groups: [] };
let saving = Promise.resolve();

const post = (path) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(draft) });
const say = (text, className) => {
  byId('state').textContent = text;
  byId('state').className = className || '';
};

function save() {
  saving = saving.then(() => post('/taxonomy')).then(async (response) => {
    say(response.ok ? 'draft saved' : 'NOT SAVED: ' + (await response.text()), response.ok ? '' : 'fail');
  }).catch((error) => say('NOT SAVED: ' + error.message, 'fail'));
}

const nameOf = (group) => group.title || group.id || 'untitled group';

function move(recordId, target) {
  for (const group of draft.groups) group.recordIds = group.recordIds.filter((each) => each !== recordId);
  if (target !== undefined) target.recordIds.push(recordId);
  render();
  save();
}

function merge(from, into) {
  into.recordIds.push(...from.recordIds);
  draft.groups = draft.groups.filter((each) => each !== from);
  render();
  save();
}

function chooser(label, options, chosen) {
  const select = el('select');
  select.append(new Option(label, ''));
  for (const [text, value] of options) select.append(new Option(text, value));
  select.addEventListener('change', () => chosen(select.value));
  return select;
}

function card(note) {
  const node = el('div', undefined, 'step');
  node.draggable = true;
  node.addEventListener('dragstart', (event) => event.dataTransfer.setData('text/plain', note.recordId));
  const options = [['Not grouped', 'none'], ...draft.groups.map((group, index) => [nameOf(group), String(index)]), ['New group', 'new']];
  node.append(el('strong', note.caseId), el('pre', note.note || '(no note)'), chooser('Move to...', options, (value) => {
    if (value === 'new') draft.groups.push(emptyGroup());
    move(note.recordId, value === 'none' ? undefined : draft.groups[value === 'new' ? draft.groups.length - 1 : Number(value)]);
  }));
  return node;
}

const emptyGroup = () => ({ id: '', title: '', fail: '', pass: '', recordIds: [] });

function droppable(node, target) {
  node.addEventListener('dragover', (event) => event.preventDefault());
  node.addEventListener('drop', (event) => {
    event.preventDefault();
    const recordId = event.dataTransfer.getData('text/plain');
    if (notes.some((each) => each.recordId === recordId)) move(recordId, target);
  });
}

function field(group, key, label) {
  const input = el('input');
  input.value = group[key];
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.dataset.field = draft.groups.indexOf(group) + '.' + key;
  input.addEventListener('change', () => {
    group[key] = input.value.trim();
    save();
    // Redrawn after focus has moved on, and put back where it went.
    setTimeout(() => {
      const next = document.activeElement.dataset.field;
      render();
      if (next) document.querySelector('[data-field="' + next + '"]').focus();
    });
  });
  return input;
}

function column(group) {
  const node = el('section', undefined, 'column');
  const others = draft.groups.flatMap((other, index) => (other === group ? [] : [[nameOf(other), String(index)]]));
  const remove = el('button', 'Remove group');
  remove.addEventListener('click', () => {
    draft.groups = draft.groups.filter((each) => each !== group);
    render();
    save();
  });
  node.append(
    field(group, 'title', 'Title'), field(group, 'id', 'id_in_snake_case'),
    field(group, 'fail', 'Fail means...'), field(group, 'pass', 'Pass means...'),
    el('h2', group.recordIds.length + ' notes'),
    ...notes.filter((note) => group.recordIds.includes(note.recordId)).map(card),
    chooser('Merge into...', others, (value) => value !== '' && merge(group, draft.groups[Number(value)])),
    remove,
  );
  droppable(node, group);
  return node;
}

function render() {
  const placed = new Set(draft.groups.flatMap((each) => each.recordIds));
  const loose = notes.filter((each) => !placed.has(each.recordId));
  byId('counts').textContent = notes.length + ' failed traces, ' + loose.length + ' not grouped';
  byId('loose').replaceChildren(...(notes.length ? loose.map(card) : [el('p', 'No trace is labelled Fail yet.')]));
  byId('groups').replaceChildren(...draft.groups.map(column));
}

byId('add').addEventListener('click', () => {
  draft.groups.push(emptyGroup());
  render();
  save();
});

byId('accept').addEventListener('click', async () => {
  await saving;
  const response = await post('/accept');
  say(await response.text(), response.ok ? 'pass' : 'fail');
});

(async () => {
  [notes, draft] = await Promise.all(['/notes', '/taxonomy'].map((path) => fetch(path).then((each) => each.json())));
  // A trace relabelled since the draft was saved no longer belongs to a group.
  const failed = new Set(notes.map((each) => each.recordId));
  for (const group of draft.groups) group.recordIds = group.recordIds.filter((each) => failed.has(each));
  droppable(document.querySelector('[data-group]'), undefined);
  render();
})();
`;
