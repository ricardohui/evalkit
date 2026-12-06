# Eval harness

A TypeScript harness for evaluating LLM Subjects. Needs Node 25 or later.

```sh
pnpm install
pnpm verify
pnpm build
ln -s "$PWD/dist/cli/main.js" /usr/local/bin/evalkit   # once; remove with: rm /usr/local/bin/evalkit
```

Run `pnpm build` again after changing the source.

## Quick start: run, gate and review an agent (offline)

Everything in this walk-through uses a scripted model, so nothing is billed and it needs no
credentials. It evaluates the support agent in `examples/support-agent/`.

**1. Run the suite.** A suite is a `*.eval.ts` file: cases, failure modes, checks and thresholds.

```sh
evalkit run examples/support-agent/support-agent.eval.ts --trials 2 --gate
```

```text
Suite: support-agent
Cases: 34
Trials per case: 2

| failure mode | passed  | pass rate | 95% interval     | threshold | gate      |
|--------------|---------|-----------|------------------|-----------|-----------|
| wrong_answer | 68 / 68 | 100.0%    | 100.0% to 100.0% | 90.0%     | PASS      |
| wrong_tools  | 68 / 68 | 100.0%    | 100.0% to 100.0% | 95.0%     | PASS      |
| wasted_steps | 68 / 68 | 100.0%    | 100.0% to 100.0% | -         | not gated |
```

The run is saved as `results/support-agent-<time>.json` (see the result file below). The
exit code is 0 when every gated failure mode held and 1 when one did not.

**2. Make it fail on purpose.** `PROMPT=initial` runs the same agent with its weak prompt:

```sh
PROMPT=initial evalkit run examples/support-agent/support-agent.eval.ts --trials 2 --gate
```

```text
| wrong_answer | 34 / 68 | 50.0%     | 35.3% to 67.6%   | 90.0%     | FAIL: below 90.0% |
| wrong_tools  | 32 / 68 | 47.1%     | 32.4% to 64.7%   | 95.0%     | FAIL: below 95.0% |
GATE FAILED: wrong_answer: below 90.0%
```

Add `--baseline results/<good run>.json` to also fail when a mode got worse than an earlier
run, and `--markdown report.md` to write the table for a pull request comment.

**3. Look at the traces that failed.** Export a review queue from the failed run, then open it:

```sh
evalkit review export examples/support-agent/support-agent.eval.ts --task open_coding \
  --from results/support-agent-<time>.json
```

```text
55 items in examples/support-agent/reviews/support-agent/open_coding-<time>/queue.jsonl
(13 passing traces left out; --select all keeps them)
```

```sh
evalkit review serve examples/support-agent/reviews/support-agent/open_coding-<time>/queue.jsonl --annotator kim
```

This serves a page on `http://127.0.0.1:4173` (`--port` changes it). For each trace press **P**
(pass), **F** (fail, then type what went wrong first and press Enter) or **D** (defer). Labels are
appended to `labels.jsonl` beside the queue as you go.

**4. Turn the notes into failure modes.** Open **Group notes** in the page, sort the notes of
failed traces into groups, give each a title, an id and what Fail and Pass mean, then press
**Accept as failure modes**. That writes `failure-modes.json` next to the queue. Add each accepted
mode to your suite with a check, and run again.

### All commands

| Command | What it does |
|---|---|
| `evalkit run <file>.eval.ts [--case id] [--trials n] [--gate] [--baseline result.json] [--markdown file]` | Run a suite, report each failure mode, optionally gate |
| `evalkit review export <suite> --task open_coding\|gold --from <result.json>` | Make a review queue from saved results |
| `evalkit review serve <queue.jsonl> --annotator <name> [--port n]` | Review a queue in the browser (any producer's queue) |
| `evalkit review check <queue.jsonl> [labels.jsonl]...` | Check files made by your own tools against the protocol |
| `evalkit labels ingest <suite> --queue <queue.jsonl> <labels.jsonl>...` | Merge labels from any reviewer |
| `evalkit review export <suite> --task gold --mode <id> --from <result.json>` | Make a queue to label one judged mode in the web page, then `review serve` and `labels ingest` |
| `evalkit validate-judge <suite> --mode <id> --dev\|--freeze` | Measure a judge against your labels |
| `evalkit run <dataset> --subject\|--model\|--agentcore ...` | Run a plain dataset (see Plain datasets below) |

Exit codes: 0 passed, 1 a gate or check failed, 2 a usage or configuration error.

## Eval suites

An evaluation written as a TypeScript file, like a unit test:

```ts
import { caseOf, checks, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';

const editedSource = failureMode({ id: 'edited_source', title: 'The code under test was changed' });

export default defineSuite({
  id: 'unit-test-skill',
  target: targets.headlessAgent({ harness: 'claude', model: 'claude-haiku-5-5', skillDir: 'skills/unit-test', repoDir: 'sample-repo' }),
  failureModes: [editedSource],
  cases: [caseOf({ id: 'cart', input: { userMessage: 'Add tests for the cart.' } })],
  assessors: [codeAssessor({ name: 'source-untouched', failureMode: editedSource.id, score: checks.filesUnchanged(['src/cart.ts']) })],
  thresholds: { edited_source: { minPassRate: 1, minTrials: 3 } },
});
```

```sh
evalkit run unit-test.eval.ts [--case <id>] [--trials 3] [--gate] [--baseline <result.json>]
```

- Each failure mode is judged, reported and gated on its own, with a 95% interval.
- Targets: `headlessAgent` (claude), `inProcess` (your function), `subject`, `agentCore`.
- Judge assessors answer Pass or Fail. A judged mode can have a threshold only once the
  judge has been validated against your own labels.

Add `--markdown report.md` to write the same table as markdown, for a pull request comment.

### In CI

`.github/workflows/eval.yml` runs `examples/returns-desk` on every pull request and
comments the per-failure-mode table, with `--gate` failing the check. It assumes an AWS
role with OIDC, so no keys are stored: deploy `infra/github-actions-bedrock.yml` with
`SubjectPrefix` set to the `sub_claim_prefix` that
`gh api repos/OWNER/REPO/actions/oidc/customization/sub` reports (new repositories use an
immutable subject that carries owner and repository ids), then set the repository **secret**
`AWS_ROLE_ARN` to the stack's output (a secret, so the account id stays out of public logs).
Only the repository owner's runs use the role. Commit a result file as
`baselines/returns-desk.json` to make the pipeline fail on a regression from it.

### A simulated user

For an agent that asks questions back, give a case a user to talk to:

```ts
caseOf({
  id: 'return-without-id',
  origin: 'synthetic',
  input: {
    userMessage: 'I want to return something',
    simulatedUser: { goal: 'return the coffee grinder', facts: ['the order is A200'], maxTurns: 6 },
  },
})
```

Name the model in the suite with `simulator: { model, provider }`. The user answers only
from its facts, and stops when its goal is met. Add `checks.goalReached()` to a failure
mode of your own to fail conversations that hit the turn limit. Works with `claude`
headless, `agentCore` and `targets.subject` with a `converse()` method.

With `claude` headless as the agent, set its role with `targets.headlessAgent({ instructions })`:
headless runs are restricted, so a `CLAUDE.md` in the repo folder is ignored. A full example, where
`claude` plays both the returns desk and the customer (about a cent a run), is
`examples/claude-conversation/`.

### Reviewing traces

```sh
evalkit review export my.eval.ts --task open_coding --from results/<run>.json
evalkit review serve reviews/<suite>/<queue>/queue.jsonl --annotator <you>
evalkit labels ingest my.eval.ts --queue <queue.jsonl> <labels.jsonl>
```

- `open_coding`: Pass or Fail per trace, with a note on the first thing that went wrong.
  The queue holds every trace that failed a check, plus a random few that did not (about a
  fifth of the queue), because checks miss failures. `--select all` keeps every trace.
- `gold --mode <id>`: Pass or Fail for one judged mode. Ingested gold labels are what
  `validate-judge` uses.
- Keys: P pass, F fail, D defer, N next, B back. After F, type the note and press Enter.
  Click a step before or after F, then save the note, to mark where it first went wrong.
- **Group notes** (top of the page, or `/groups`) sorts the notes of failed traces into
  candidate failure modes. Nothing counts until you press Accept, which writes
  `reviews/<suite>/failure-modes.json`. Add the modes and their checks to the suite yourself.
- Queues are blind: no check or judge verdicts. The page listens on this computer only.
- The page renders any queue that follows `evalkit.review-item/v1`, from any producer.
  `schemas/` holds the JSON Schemas for it and for `evalkit.label/v1`.
- `evalkit review check <queue.jsonl> [labels.jsonl]` tests files made by your own tools.
- `apply_modes` queues are not supported. `prefill` suggestions are never shown.
- Queues and labels hold full traces. Check them for private material before committing.

### Validating a judge

```sh
evalkit run my.eval.ts --trials 3                      # collect outputs
evalkit label my.eval.ts --mode <id> --from results/<run>.json --annotator <you>
evalkit validate-judge my.eval.ts --mode <id> --dev    # tune the definitions
evalkit validate-judge my.eval.ts --mode <id> --freeze # measure once on test
```

- `label` shows what the judge sees, never its verdict. `--redo <recordId>` corrects an answer.
- Cases are split into train, dev and test. Dev and test each need 30 Pass and 30 Fail,
  so plan for about 140 labelled outputs from many different cases.
- The judge gets up to 4 examples from train, and train cases are left out of that mode's results.
- `--dev` lists disagreements and reruns 3 to 5 times. It calls the judge once per record per run.
- To gate, both the true pass rate and the true fail rate must reach 80% (`minTpr`, `minTnr`).
  The record expires after 28 days (`revalidateAfterDays`), or when the model, the
  definitions or the examples change. New labels on train cases can change the examples.
- Validated modes report a corrected pass rate beside the observed one.
- Commit `judges/<suite>/` with the suite. It holds the labelled outputs, so check them first
  for anything private.

## Trace and review schemas

Three files carry a trace from a run to a person and back. Their schemas are stable
(`/v1`), and the second and third ship as JSON Schemas in `schemas/`
(`review-item.v1.json`, `label.v1.json`, regenerated with `pnpm schemas`). Unknown fields are
kept, never rejected, so a producer can add its own.

### 1. The result file: `results/<suite>-<time>.json`

```json
{
  "suiteId": "support-agent",
  "startedAt": "2026-12-06T22:28:00.894Z",
  "target": { "label": "subject", "model": "scripted" },
  "cases": 34, "trialsPerCase": 2, "costUsd": 0,
  "modes": [{ "id": "wrong_tools", "kind": "code", "passed": 68, "scored": 68, "errors": 0, "rate": 1, "interval": { "low": 1, "high": 1 } }],
  "trials": [{
    "caseId": "returns-18", "trial": 2, "latencyMs": 0.2,
    "output": "Your return accepted.",
    "trajectory": { "iterations": 2, "steps": [
      { "type": "user", "content": "I want to return A111." },
      { "type": "tool_call", "tool": "lookup_order", "arguments": { "orderId": "A111" }, "result": "{...}", "latencyMs": 1, "error": { "message": "...", "origin": "agent" } },
      { "type": "response", "content": "Your return accepted." }
    ] },
    "judgements": [{ "assessor": "tools", "failureMode": "wrong_tools", "outcome": "fail", "reason": "missing: process_return" }],
    "usage": [{ "model": "scripted", "inputTokens": 40, "outputTokens": 12, "costUsd": 0 }],
    "conversation": { "turns": 2, "endedBy": "goal_met" }
  }]
}
```

- **Trajectory steps** are `tool_call` (`tool`, `arguments`, optional `result`, `latencyMs`,
  `error.origin` of `agent` or `infrastructure`), or a message of type `user`, `thought` or
  `response` (`content`). `iterations` counts model turns.
- A judgement's `outcome` is `pass`, `fail`, `error` or `not_applicable`. Other trial fields,
  present when the target gives them: `contexts` (retrieved passages), `files` (what a coding
  agent changed), `skillLoaded`, `costUsd`, `error`, `conversation` (simulated users only).
- Your own agent returns this shape from `subject.respond()` (see Agents below), or you convert a
  trace from another tool to the review item below, which needs no result file at all.

### 2. The review item: one JSON line per trace in `queue.jsonl`

`evalkit.review-item/v1`. `evalkit review export` writes it; any tool can.

```json
{
  "schema": "evalkit.review-item/v1",
  "itemId": "q1/1",
  "queueId": "q1",
  "task": "open_coding",
  "reason": "failure",
  "blind": true,
  "record": {
    "recordId": "run-7/deploy/1",
    "caseId": "deploy",
    "output": "Deployed to us-east-1.",
    "steps": [
      { "kind": "message", "role": "user", "content": "Set up the pipeline" },
      { "kind": "question", "content": "Which cloud?", "options": [{ "id": "aws", "label": "AWS" }, { "id": "gcp", "label": "GCP" }] },
      { "kind": "answer", "content": "AWS", "optionId": "aws" },
      { "kind": "tool_call", "name": "write_file", "input": { "path": "workflow.yml" }, "id": "t1" },
      { "kind": "tool_result", "name": "write_file", "output": "ok", "isError": false, "id": "t1" }
    ],
    "artifacts": { "workflow.yml": "region: us-east-1" },
    "meta": { "model": "gpt-x", "harness": "vscode", "target": "skill", "versions": {}, "trial": 1, "latencyMs": 1200, "turns": 2, "hitTurnCap": false }
  },
  "case": { "id": "deploy", "input": "Set up the pipeline", "reference": "uses the region the user chose" },
  "failureModes": [],
  "prefill": []
}
```

| Field | Required | Meaning |
|---|---|---|
| `itemId` | yes | Unique in the queue. Labels point back to it |
| `queueId`, `task` | yes | `task` is `open_coding` (free-text notes), `gold` (judge one failure mode) or `apply_modes` (not supported by the built-in page) |
| `reason` | yes | Why it is in the queue: `random`, `failure`, `uncertainty` or `promoted` |
| `blind` | no (false) | When true the reviewer is shown no check or judge verdicts |
| `record.recordId` | yes | Stable id of the trace. Unique per trace |
| `record.steps` | yes | The conversation and actions in order (kinds below) |
| `record.output` | yes | The final answer |
| `record.artifacts` | yes (may be `{}`) | Name to content. `files`, `contexts` and `skill` get their own view; anything else is shown as text |
| `record.meta` | yes | `model`, `harness`, `target`, `versions`, `trial`, `latencyMs`, `turns`, `hitTurnCap`; optional `costUsd` |
| `case` | no | The task as given: `input` is a string, a list of `{role, content}`, or `{userMessage, earlierTurns?}` |
| `failureModes` | gold only | The one mode the reviewer judges: `id`, optional `title`, `fail`, `pass` |
| `prefill` | no | Ignored by the page: suggestions are never shown, so they cannot lead the reviewer |

**Step kinds** (`record.steps[]`, each has `kind`):

| `kind` | Fields | Shown as |
|---|---|---|
| `message` | `role` (`user` or `assistant`), `content` | a chat bubble |
| `tool_call` | `name`, `input`, optional `id` | the call and its arguments |
| `tool_result` | `name`, `output`, `isError`, optional `id` | the result, in red if `isError`. Same `id` as its call |
| `question` / `answer` | `content`; `options[{id,label}]` / `optionId` | the agent asking the user a question, and the reply |
| `skill_loaded` | `name` | a marker that a skill was loaded |

### 3. The label: one JSON line per judgement in `labels.jsonl`

`evalkit.label/v1`. The page writes it; your reviewer must too.

```json
{
  "schema": "evalkit.label/v1",
  "labelId": "0b6e6b5e-6c1e-4c5e-9d57-0f6c1d6a1f11",
  "itemId": "q1/1",
  "recordId": "run-7/deploy/1",
  "task": "open_coding",
  "verdict": "fail",
  "note": "It deployed to us-east-1 without asking which region",
  "firstFailureStep": 3,
  "annotator": "kim",
  "aiAssisted": false,
  "tool": { "name": "my-reviewer", "version": "1" },
  "createdAt": "2026-12-06T22:40:00.000Z"
}
```

`verdict` is `pass`, `fail` or `defer`. `firstFailureStep` is an index into `record.steps` and is
optional. `failureMode` is required on `gold` labels (the id from the item's `failureModes[0]`)
and absent otherwise. `supersedes` holds the `labelId` of an earlier label this one corrects.

**Rules that `review check` and `labels ingest` enforce**, so no reviewer can break them:

1. The `itemId` exists in the queue, and `recordId` and `task` match that item.
2. A gold label names the item's failure mode; an open-coding label names none.
3. Labels are append-only. To correct one, append a new label with `supersedes` set to the old
   `labelId`; it must be the same `annotator` and the same `recordId`.
4. `aiAssisted: true` is refused in blind and gold queues. Human labels stay human.
5. Never write a label for someone else. Their verdicts are theirs.

## Build your own review interface

The built-in page is one reviewer. The contract is only the two files above, so anything that
reads `queue.jsonl` and appends `labels.jsonl` is a reviewer: a terminal tool, a web app, a
spreadsheet export, an IDE panel. There are two separate jobs, and you may need only one.

### A. Review traces from another tool in the built-in page

Convert the traces into queue lines, check them, serve them.

```sh
node examples/custom-reviewer/convert-trace.ts my-trace.json queue.jsonl
evalkit review check queue.jsonl
evalkit review serve queue.jsonl --annotator kim
```

`examples/custom-reviewer/convert-trace.ts` is about 50 lines, and the only part to change is
`stepsOf`, which maps your tool's events to the step kinds above. For example this export
(from a made-up tool) in `my-trace.json`:

```json
{ "sessionId": "s-42", "model": "gpt-x", "tool": "vscode", "events": [
  { "type": "user", "text": "Add tests for the cart" },
  { "type": "tool", "name": "read_file", "args": { "path": "src/cart.ts" }, "output": "export const cart = 1;" },
  { "type": "tool", "name": "run_tests", "args": {}, "output": "command not found", "failed": true },
  { "type": "assistant", "text": "I could not run the tests." } ] }
```

becomes one item with a user message, two tool calls with their results (the failed one in red)
and the assistant's reply, and the page shows it like any trace from `evalkit run`. A bad line
is reported with its number and field:

```text
bad.jsonl line 1: ✖ Invalid input: expected string, received undefined → at queueId
```

`review check` exits 1 when any line breaks the protocol. For VS Code Copilot or AgentCore,
write the equivalent of `stepsOf` for their export or trace format; AgentCore spans are already
read by the `agentCore` target (see AgentCore below).

### B. Write a different front end

`examples/custom-reviewer/web-reviewer.ts` is a complete review web page in about 190 lines, a
small server and one page, using nothing from evalkit. Start it on a queue:

```sh
node examples/custom-reviewer/web-reviewer.ts queue.jsonl labels.jsonl --annotator kim
# reviewing 1 items as kim: http://127.0.0.1:4180
```

Open the address (`--port` changes it). The page shows the task, every step in order (user
and assistant messages, tool calls, results with failures in red, questions and answers), the
final answer and any artifacts. Press **Fail**, type what went wrong first, click the step where
it began (it is outlined) and press **Save as fail**; **Pass** and **Defer** save straight away.
**Back** and **Next** move between traces, and it opens on the first trace you have not labelled,
so you can stop and continue.

It also shows how to keep the protocol's guarantees. The server, not the page, builds every
label, so a page cannot claim to be another annotator or an AI-assisted label; answering a trace
again appends a label that `supersedes` the last one, never an edit; a gold item's failure mode
is named for you; and the server refuses requests that are not addressed to this computer, so
another website cannot drive it. The page draws traces with `textContent`, never HTML, because
a trace holds text an agent or a user wrote.

A reviewer of your own needs five things:

1. **Read** `queue.jsonl`: one JSON object per line.
2. **Show** `record.steps` in order, then `record.output`. Show `artifacts` too. Do not show
   check or judge verdicts when `blind` is true.
3. **Append** one label per decision with a fresh `labelId`, `aiAssisted: false` and your
   `tool: { name, version }`. Add `failureMode` for gold items.
4. **Correct, never edit**: append a label with `supersedes`.
5. **Verify**, then bring the labels back:

```sh
evalkit review check queue.jsonl labels.jsonl                          # exit 0 means valid
evalkit labels ingest my.eval.ts --queue queue.jsonl labels.jsonl      # merge into the suite's labels
```

Do not touch `labels.jsonl` files other people are appending to. Check queues and labels for
private material before committing them: they hold full traces.

The built-in page (`evalkit review serve`) also offers `/queue` and `/labels` as JSON if you
want to build a front end over its server rather than the files, but the files are the
supported contract.

## Plain datasets and other commands

The commands below run a plain dataset (cases in a JSON file) rather than a suite.

```sh
evalkit validate templates/classification.json

# a prompt, run through `claude` headless
evalkit run dataset.json --model claude-haiku-5-5 --system-prompt "Answer in one word."

# your own code: a module export taking the input and returning a string or { output, usage? }
evalkit run dataset.json --subject ./agent.ts#answer --scorer exact_match --scorer '!length_max:200'

# save a baseline, then gate later runs against it
evalkit run dataset.json --subject ./agent.ts --golden golden/baseline.json --save-golden
evalkit run dataset.json --subject ./agent.ts --golden golden/baseline.json --output markdown
```

```sh
# a skill: claude works in a new folder per case, with the skill and then without it
evalkit run cases.json --agent claude --skill ./skills/unit-test --scorer skill_trigger --scorer tests_pass --scorer files_unchanged
evalkit run cases.json --agent claude --no-skill --scorer skill_trigger --scorer tests_pass
```

See `examples/skill-eval/`; `tests_pass` runs code the agent wrote.

Exit codes: 0 passed, 1 gate or validation failed, 2 usage or configuration error.

## Release checks

```sh
evalkit run dataset.json --subject ./agent.ts --preset pre-merge   # deterministic scorers only
evalkit run dataset.json --subject ./agent.ts --preset nightly     # adds the judge
evalkit run dataset.json --subject ./agent.ts --preset release     # consensus judge, tolerance 0.02
evalkit run dataset.json --subject ./agent.ts --repeat 3           # how much do results move?
evalkit compare-runs results/a.json results/b.json                 # two subjects, same dataset
evalkit prompt register triage prompt.txt --version v1 --author kim --changelog "first"
evalkit run dataset.json --model <id> --system-prompt prompt:triage@v1
```

Every preset applies the gate. `release` needs `releaseJudgeModels` (two or more) or a rubric file with `models`. `--repeat` multiplies the cost and turns the score cache off.

## Human review

```sh
evalkit annotate create results/<report>.json --out batch.json   # 70% failures, 30% passes, at most 50
evalkit annotate do batch.json --annotator kim                   # answers are saved as you go
evalkit annotate status batch.json
evalkit annotate agreement batch.json
evalkit annotate calibration batch.json --out calibration-cases.json && evalkit calibrate calibration-cases.json
evalkit annotate golden batch.json --out candidates.json
```

`--gold gold.json` (`[{ "input", "output", "expected"?, "score": 1-5 }]`) hides known-score questions among the items. The batch file holds them, so do not let annotators open it. Two people should not annotate the same file at the same moment.

## Experiments and dashboard

```sh
evalkit run dataset.json --subject ./agent.ts --experiment "shorter prompt" --notes "cut examples"
evalkit experiments                                   # history and best per dataset version
evalkit migrate results/old.json results/new.json     # exit 1 if any metric drops beyond tolerance
evalkit dashboard --out dashboard.html --weeks 4      # one self-contained page
```

The dashboard shows inputs and outputs from your reports and samples, so share it with the same care as the data.

## Production

Use these from your service:

```ts
import { fileProductionStore, guardrailPipeline, monitor, piiGuardrail, shadowDecision } from 'evalkit';

const guarded = guardrailPipeline([piiGuardrail('redact')]).check(reply); // deliver guarded.output
const watch = monitor({ store: fileProductionStore('production'), scorers, rate: 0.05 });
void watch.observe({ requestId, input, output: guarded.output });      // never rejects
```

Run `evalkit monitor check` on a schedule (config: `productionDir`, `retentionDays`, `alerting`); it exits 1 on a critical alert, which needs two checks a day apart to both breach. Record what an alert turned out to be with `evalkit monitor outcome <id> real|transient|false-alarm`. `shadowDecision(currentSamples, candidateSamples)` advises promote or rollback.

PII redaction is pattern matching: it catches common email, phone, SSN and card formats, not names or addresses. The file store suits one process; several writers can lose samples.

## Datasets

```sh
evalkit dataset register cases.json --name support --version v1 --changelog "first set"
evalkit run registry:support --subject ./agent.ts          # latest; registry:support@v1 for one version
evalkit dataset history support
evalkit dataset add-failure results/<report>.json --case <caseId> --name support --version v2 --changelog "..." --expected "the right answer"
evalkit dataset generate "route support tickets" --model <id> --count 10 --out draft.json
evalkit compare registry:support@v1 registry:support@v2
```

Versions live in `registryDir` (default `datasets/`) and cannot be changed once registered. Generated cases are drafts: check them before use. `generate` calls the `judgeProvider` model backend.

## Scorers

`--scorer name[:argument]`, repeatable; a leading `!` makes a scorer required. Default: `exact_match` and `contains`.

`exact_match`, `contains`, `contains_all` (reads `metadata.required_facts`), `contains_any:a,b`, `forbidden:a,b`, `regex:<pattern>`, `levenshtein`, `length_max:<chars>`, `json_match`, `json_schema:<file>`, `json_syntax`, `typescript_syntax`, `judge[:rubric.json]`, `tool_correctness`, `tool_order`, `trajectory_efficiency`, `coherence`, `task_completion`, `context_relevance`, `faithfulness`, `answer_completeness`, `context_recall`, `declines`.

### Retrieval

Return `{ output, contexts: string[] }` from your subject, or set `metadata.retrieved_contexts` on the case. `context_recall` needs `metadata.ground_truth_contexts`; `relevance_threshold` overrides the relevance pass mark; `declines` applies to cases with `metadata.unanswerable: true` and is always required. When both a retrieval and a generation scorer run, the report says where the problems are.

### Agents

Agent scorers need the subject to return `{ output, trajectory }`; without a trajectory they are not applicable. Cases may set `metadata.expected_tools`, `expected_args`, `max_iterations` and `category`.

```ts
import { recordTrajectory } from 'evalkit';

export default async function answer(input: string) {
  const recorder = recordTrajectory();
  const lookupOrder = recorder.tool('lookup_order', async ({ orderId }: { orderId: string }) => findOrder(orderId));
  recorder.iteration(); // once per model turn
  const output = await myAgent(input, { lookupOrder });
  return { output, trajectory: recorder.trajectory() };
}
```

To import `evalkit` in your own project, run `pnpm add /path/to/harness` there. Pass `recordTrajectory({ availableTools: [...] })` and cases expecting a tool not in that list are reported as stale and not scored. Throw `InfrastructureError` from a tool for failures that are not the agent's fault. The trajectory format is `{ iterations, steps: [{ type: 'tool_call', tool, arguments, result?, latencyMs?, error?: { message, origin } } | { type: 'user' | 'thought' | 'response', content }] }`.

### Bedrock

```sh
evalkit run dataset.json --provider bedrock --model global.anthropic.claude-sonnet-5
```

Config: `bedrock: { region, endpoint }` for the region (else the AWS default), `judgeProvider: "bedrock"` and `judgeModel` to judge there. Use an inference profile ID where the model needs one. Newer Claude models refuse `temperature`; it is then dropped and reported as not applied. Bedrock reports no cost, so it shows as unknown.

To add another provider, implement `ModelRunner` and check it with `modelRunnerContract`.

### AgentCore

```sh
evalkit run dataset.json --agentcore arn:aws:bedrock-agentcore:<region>:<account>:runtime/<id> --scorer tool_correctness
evalkit run dataset.json --agentcore agent.json
```

`agent.json`: `{ "arn": "...", "qualifier": "...", "payload": { "prompt": "{{input}}" }, "outputPath": "output" }`. Only `arn` is required; the values shown for `payload` and `outputPath` are the defaults. The agent may reply with JSON, a stream or text. For agent scorers it must include `trajectory` (format above) in its JSON reply, or in a streamed event. Credentials come from the usual AWS chain and need `bedrock-agentcore:InvokeAgentRuntime`. Add `"traces": {}` to read the trajectory, retrieved passages and token usage from the agent's OpenTelemetry spans in CloudWatch; see `examples/agentcore-support-agent/`. A case with `earlierTurns` sends those messages first in the same session. Each case is a new session, each message is invoked once (never retried, so actions are not repeated) and is a real, billable call. Agents behind OAuth inbound auth are not supported.

### Judges

`judge` uses a four-criterion rubric and `judgeModel` (default `claude-sonnet-5-5`). A rubric file may set `criteria` (`name`, `description`, `weight`, `scale`), `passScore` (default 3.5 out of 5), `instructions`, `models` (several give a consensus judge) and `lengthPenalty`. `evalkit calibrate calibration.json` compares judge and human scores; the file is `{ "judgeModel": "...", "cases": [{ "caseId": "...", "humanScore": 4, "judgeScore": 5 }] }`.

## Settings

Optional `evalkit.config.json` (or `--config`): `resultsDir`, `goldenDir`, `passThreshold`, `regressionTolerance`, `maxConcurrency`, `timeoutMs`, `maxRetries`, `judgeModel`, `judgeProvider`, `bedrock`, `agent.maxBudgetUsdPerRun` (default 0.1), `scenarios` (tag to plain-language scenario), `dimensions` (scorer to quality dimension).

### Cost and budgets

Cost is what the model runner reports, else an estimate from `prices`, else unknown. In the config: `prices: { "<model>": { "inputPerMillion": 3, "outputPerMillion": 15 } }`, `budgetUsd` (stops starting new cases; the run is incomplete and fails any gate; cases already running finish, so it can overshoot) and `requestBudgetUsd` (flags cases whose subject cost is higher). Calls that failed report no usage and are not counted.

### Cache and tiers

Judge scores are cached in `.eval-cache/` (`cacheDir`), keyed by the scorer and its configuration, provider, model and everything judged; errors are not cached and entries unused for 30 days are removed. Use `--no-cache` (or `"cache": false`) when you want the judge asked again, for example to measure how much it varies. `--tiered` runs the scorers that need no model first and skips the judges, failing the case, when those average below 0.3.

## Guides

[Quickstart](docs/guides/quickstart.md), [scorer cookbook](docs/guides/scorer-cookbook.md), [annotated dataset case](docs/guides/dataset-template.md), [annotation guideline](docs/guides/annotation-guideline.md). CI and pre-commit examples are in `examples/ci/`; a worked agent in `examples/support-agent/`, a deployed one in `examples/agentcore-support-agent/`, and a skill evaluation in `examples/skill-eval/`. Each has a `.eval.ts` (or `.mts`) suite.

## Status

All required items in `docs/PRD.md` are built. Skill evaluation (REQ-160..165) works with `claude` headless only, not opencode or Copilot. The optional extensions are not built. AgentCore with CloudWatch traces and Bedrock judging with Amazon Nova have been run against real AWS; automated tests use local stand-ins.

<!-- pipeline check -->
