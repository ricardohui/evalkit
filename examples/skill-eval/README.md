# Evaluating a skill

A small `unit-test` skill, a sample repo for it to work on (`sample-repo/`, five modules
and no tests), six cases, and checks that need no model to judge them. Each case copies
the repo into a new folder, so the agent never changes the original.
By default the agent is Nova Pro on Amazon Bedrock and the judge is Nova 2 Lite, so it runs the
same on your computer and in CI (`.github/workflows/eval.yml`, on every pull request). These are
real runs: they need AWS credentials for Bedrock in `us-east-1` and cost about $0.12. Set
`HARNESS=claude` to run Claude Code on this computer instead (it needs a Claude account, and the
agent then gets a sandboxed shell). `AGENT_MODEL=<bedrock model id>` tries another agent model.

The Bedrock agent is `src/agent-runners/bedrock-agent.ts`: file tools confined to the case's
folder and a Skill tool, with no shell. It is not Claude Code, so its results differ from the
Claude measurements below, which are kept for comparison.

## Run it

`unit-test.eval.ts` is the whole evaluation: the target, the cases, the failure modes,
one assessor for each, and the thresholds. From `harness/`, run `pnpm build`, then from
this folder (Node 25 or later):

```sh
node ../../dist/cli/main.js run unit-test.eval.ts --trials 3 --gate
node ../../dist/cli/main.js run unit-test.eval.ts --case cart              # one case, once
SKILL=skills-v2/unit-test node ../../dist/cli/main.js run unit-test.eval.ts --trials 3 \
  --baseline results/<earlier>.json --gate                                 # another version
SKILL=none node ../../dist/cli/main.js run unit-test.eval.ts --trials 3    # without the skill
```

Each case copies `sample-repo/` into a new folder, so the agent never changes the
original. The agent is Claude Haiku 5.5; the `clear-names` judge is Claude Sonnet 5.5.

## Writing your own

| In the file | What it is |
|---|---|
| `targets.headlessAgent` | the agent, the skill folder and the repo it starts from |
| `caseOf` | one request, with `tags` the assessors read |
| `failureMode` | one kind of mistake; judges also need `pass` and `fail` |
| `codeAssessor` | answers Pass or Fail in code; `checks.*` are ready made, or write your own function |
| `judgeAssessor` | asks a model; `appliesTo` limits which cases |
| `thresholds` | `minPassRate` and `minTrials` per failure mode; `--gate` enforces them |

A repo may have up to 50 files; `node_modules` and `.git` are skipped, so tests cannot
use installed packages yet.

## What the gate holds

Measured with Nova Pro as the agent (2026-12-07, 3 trials, $0.12):

| failure mode | passed | gate |
|---|---|---|
| skill_misfired | 18 / 18 | 90% |
| edited_source | 18 / 18 | 90% |
| wrong_answer | 6 / 6 | 80% |
| rules_ignored | 9 / 12 | 60% |
| tests_fail | 3 / 12 | not gated |

`tests_fail` is reported but not gated: Nova Pro sometimes imports exports that do not exist
because it did not read the module first, so a gate on it would fail every pull request. Nova Lite
was worse (0 of 12), which is why Pro is the default. The judged `unclear_tests` is not gated either
until its judge is validated against your own labels. `rules_ignored` is checked only when the skill
loaded, and tests may sit in `tests/`, `src/` or `test/`.

A pull request that weakens the skill, for example a description that no longer says when to use
it, should fail `skill_misfired` in CI.

## Earlier results with Claude Code

The results below were measured on 2026-12-04 with `HARNESS=claude`, before the checks changed.

## What one run showed without a shell (2026-12-04, claude 2.1.336, Haiku 5.5, 3 trials, $0.24)

| failure mode | passed | gate |
|---|---|---|
| skill_misfired | 14 / 18 | FAIL (80% needed) |
| rules_ignored | 8 / 12 | FAIL (80%) |
| tests_fail | 8 / 12 | FAIL (80%) |
| edited_source | 17 / 18 | FAIL (100%) |
| wrong_answer | 6 / 6 | not gated |

- The stock request never loaded the skill, and once the agent changed `src/stock.ts`.
- `unclear_tests` is left out: in this run the judge passed trials that wrote no test.
  It has since been told when nothing was written; that has not been re-run.
- Six cases are too few to compare models or skill versions with confidence. Note how
  wide the 95% intervals are.

## What the checks cannot tell you

A test file can follow every rule and pass while testing very little. The `clear-names`
judge is not validated against your own judgement, so it cannot have a threshold. Four
cases are far too few to validate it (see "Validating a judge" in `harness/README.md`).

## Safety

- The suite sets `shell: 'sandboxed'`: the agent can run commands on this computer inside
  Claude Code's OS sandbox. Probed on macOS with claude 2.1.337: no network, no reading
  your home folder, and no writing to your home folder, `/tmp` or other temp folders.
  It **can** write to Claude Code's own temp folder (`/private/tmp/claude-<uid>`), which
  other sessions use, and can read most files outside your home folder.
- Environment variables whose names look like secrets are withheld from that agent.
- Without `shell`, the agent gets file tools only. Your skills, `CLAUDE.md` and MCP
  servers are not loaded either way. Session-start hooks from your settings may still run.
- `tests_pass` **runs code the agent wrote**. Node's permission model blocks writing,
  child processes, network and reading outside the folder, and no environment
  variables are passed. That limits accidents; it is not a sandbox against hostile
  code. Only add the scorer for skills and fixtures you trust.
- The spending limits are in `evalkit.config.json`: per agent run and for the whole
  command (judge calls included). A run already in progress finishes, so the total can overshoot slightly.

## Other agents

`src/agent-runners/agent-runner.ts` is the interface. opencode or Copilot each need one
implementation of it and a name in `--agent`. Neither is built.

The pipeline runs this example on every pull request from the repository owner.
