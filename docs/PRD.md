# Eval Harness: Product Requirements

Status: accepted 2026-12-03. Terms are defined in [`../GLOSSARY.md`](../GLOSSARY.md).

## Product shape

A TypeScript library and CLI. Storage is plain files. The dashboard is a static HTML file. There is no server and no database.

Priority: **M** = built in this release. **X** = an extension; built after all M items unless cut at review.

## 1. Datasets
| ID | P | Requirement |
|---|---|---|
| REQ-001 | M | Load a Dataset from a JSON array or JSONL (blank lines skipped). The name is the file stem. A case without a non-blank string `input` is rejected with file and case position. `expected`, `metadata`, `tags` are optional. |
| REQ-002 | M | Save a Dataset as JSON, omitting empty fields and creating parent directories. |
| REQ-003 | M | Filter by Tag (name becomes `name[tag]`), take a seeded reproducible sample of at most n cases (default seed 42), and report total, with/without Expected, and per-Tag counts. |
| REQ-004 | M | Validate a Dataset. Errors: empty dataset, blank input. Warnings: duplicate input after trim and lowercase, Expected shorter than 2 characters, input equal to Expected, no case tagged, no case with Expected. A Run refuses a Dataset with errors before any model call. |
| REQ-005 | M | Register Dataset Versions with label, non-empty changelog, case count, creation time and content checksum. Load the current or a named version, and list history. A version label cannot be reused; a checksum mismatch on load is an error. |
| REQ-006 | M | Generate draft synthetic cases from a task description (count, difficulty, up to 10 existing inputs to avoid), tagged `synthetic`. Drafts are never marked verified. Malformed model replies are a typed error. |
| REQ-007 | M | Turn a failed or sampled output into a new Eval Case in a new Dataset Version (error-driven expansion). |
| REQ-008 | M | Ship templates for classification, extraction, summarization, retrieval, agent and prompt-comparison datasets, each loading and validating cleanly. |
| REQ-009 | X | Diff two Datasets: added, removed, changed Expected, changed Tags, as markdown. |

## 2. Subjects and Model Runners (agreed design)

| ID | P | Requirement |
|---|---|---|
| REQ-010 | M | A Subject takes an Eval Case input and returns an output, or a typed failure, with optionally Retrieved Contexts, a Trajectory, and token/cost usage. |
| REQ-011 | M | Built-in prompt Subject: system prompt plus model on any Model Runner. Custom Subjects are loaded from a TypeScript or JavaScript module given as `path#export`. A Run without a Subject is a usage error. |
| REQ-012 | M | Model Runner adapter for `claude` headless. Input tokens include cache creation and cache reads; the CLI's reported cost is recorded. |
| REQ-013 | M | Model Runner adapter for AWS Bedrock. |
| REQ-014 | M | The Model Runner interface and its contract tests are exported so a third party can add a provider (for example opencode) and register it in code. No plugin loader. |
| REQ-015 | M | Model calls have a timeout (default 120 s) and retry transient failures (default 2 retries). |
| REQ-016 | M | A setting a Model Runner cannot honour (for example temperature on `claude` headless) is recorded in the Report as not applied. |

## 3. Runs and Reports
| ID | P | Requirement |
|---|---|---|
| REQ-020 | M | A Run applies every Scorer to every case's output and records output, Scores with reasons, latency, usage and Case Outcome. |
| REQ-021 | M | A Subject failure makes the case **errored**; it is not scored. A Scorer failure is a Scorer Error; it contributes no value to any average. |
| REQ-022 | M | A case passes if it has no errors, at least one applicable Score, the mean of applicable Scores is at least the pass threshold (default 0.7), and every Scorer marked *required* passed. |
| REQ-023 | M | A case with a Scorer Error is errored. A case where every Scorer is Not Applicable is errored with that reason. |
| REQ-024 | M | The Report holds total, passed, failed, errored, Pass Rate (passed / total), per-Scorer average with its applicable, not-applicable and error counts, average latency, and breakdown by Tag. |
| REQ-025 | M | A Run with more than 5% errored cases is flagged unreliable. |
| REQ-026 | M | Every Report is saved as JSON with enough to reproduce it: dataset name, version and checksum, Subject and prompt version, models, Scorer configurations, thresholds, time. |
| REQ-027 | M | Cases run concurrently up to a limit (default 5); Report order matches Dataset order. |
| REQ-028 | M | Tiered runs: cheap Scorers first; when their mean is below 0.3 the expensive ones are skipped, the case fails, and the skip is recorded and counted. |
| REQ-029 | M | A Score cache keyed by Scorer name and configuration, judge model, input, output, Expected and relevant metadata. In-memory layer (last 1000) over a file layer; hit rate reported; entries unused for 30 days are removed. Errors are never cached. |
| REQ-030 | M | Settings come from an optional `evalkit.config.json` (or `--config`) validated on load: directories (`datasets`, `results`, `golden`), models, concurrency, timeout, retries, pass threshold, regression tolerance (0.05). |

## 4. Deterministic Scorers
Every Scorer has a unique name, a type (binary, numeric, likert, categorical), a threshold (default 0.5) and yields Score values in 0..1; likert is normalised as score / 5. A Scorer whose required input (Expected or a metadata key) is absent is Not Applicable.

| ID | P | Requirement |
|---|---|---|
| REQ-040 | M | ExactMatch: equality after trimming, case-insensitive by default; both options configurable. |
| REQ-041 | M | Contains (case-insensitive by default), ContainsAny (listed items), RegexMatch (search). An invalid pattern is rejected at construction. |
| REQ-042 | M | ContainsAll: fraction of `metadata.required_facts` found; passes only when all are found unless a lower threshold is set. |
| REQ-043 | M | LevenshteinSimilarity: `1 - distance / longer length` on trimmed lowercased text, pass at 0.8. |
| REQ-044 | M | JsonSchemaValid: types, required, properties, items, enum, reporting the failing path. Booleans are not numbers. Unsupported keywords are rejected at construction. A schema requiring nothing produces a warning. |
| REQ-045 | M | JsonMatch: fraction of Expected fields (all, or a listed subset) equal by value and type; unparseable output fails; unparseable or non-object Expected is a Scorer Error. |
| REQ-046 | M | LengthRange in characters, words or lines; NoForbiddenContent (case-insensitive substrings). |
| REQ-047 | M | TypeScript syntax and JSON syntax validity, reading code out of a markdown fence when present. |
| REQ-048 | M | AllOf passes when all pass (score: mean, else 0, reasons of failures); AnyOf passes when any passes (score: best). A child Scorer Error propagates unless AnyOf already has a pass. |
| REQ-049 | X | WeightedComposite, MarkdownStructure, XML validity, latency bound. |

## 5. Judges and calibration
| ID | P | Requirement |
|---|---|---|
| REQ-050 | M | A Judge grades input, output, optional Expected against a Rubric. Criteria have name, description, weight (1.0) and scale (default "1=terrible, 2=poor, 3=acceptable, 4=good, 5=excellent"). Default Rubric: Correctness .4, Completeness .3, Clarity .2, Conciseness .1. |
| REQ-051 | M | The reply must carry a 1..5 score and reasoning for every Criterion. The Score is the weighted mean / 5 and passes at the Rubric's pass score (default 3.5). A missing criterion, out-of-range value, unparseable reply or call failure is a Scorer Error. |
| REQ-052 | M | The judged input and output are delimited as data, so instructions inside them are not addressed to the Judge. |
| REQ-053 | M | Default judge temperature 0 and 4096 max tokens (see REQ-016). Judge usage and cost are reported separately from Subject usage. |
| REQ-054 | M | Warn when the Judge model equals the Subject model. |
| REQ-055 | M | Length-normalised Judge: when output exceeds twice the Expected length, subtract 0.01 per 100 excess characters, at most 0.2. |
| REQ-056 | M | Consensus Judge: median over several judge configurations (mean of the middle two when even), reporting all scores and spread; spread of 0.4 or more is flagged for human review. A failed judge is excluded and listed; fewer than two successes is a Scorer Error. |
| REQ-057 | M | Calibration report over human and judge scores (1..5): count, agreement within 1 point, mean absolute error, Pearson correlation (undefined when either side has no variance), bias, disagreements; compared with targets (agreement > 80%, correlation > 0.7, bias within ±0.3, MAE < 0.8). Saved with Rubric and model version. |
| REQ-058 | M | Warn when a Run uses a judge model differing from the one that produced the Baseline or latest calibration (judge drift). |
| REQ-059 | X | Position-debiased pairwise Judge. |

## 6. Retrieval evaluation
Retrieved Contexts come from the Subject's result, or from `metadata.retrieved_contexts` when the Subject supplies none.

| ID | P | Requirement |
|---|---|---|
| REQ-060 | M | Context relevance: each context graded 0, .25, .5, .75 or 1; score is the mean, precision is the share at 0.5 or more; passes at 0.5. |
| REQ-061 | M | Faithfulness: extract claims, verify each against the contexts; score is supported / total, pass 0.8; unsupported claims listed. No claims is Not Applicable. |
| REQ-062 | M | Answer completeness with addressed and missing aspects, pass 0.7. |
| REQ-063 | M | Context recall against `metadata.ground_truth_contexts` by word-set Jaccard similarity (match at 0.8), pass 0.7, listing misses. |
| REQ-064 | M | For REQ-060..062, malformed model replies are Scorer Errors. Per-category relevance thresholds may be set in case metadata. |
| REQ-065 | M | Diagnose each case as retrieval, generation, both or no problem, with the advised fix, and report the share of each. |
| REQ-066 | M | A case marked unanswerable passes only if the Subject declines. |
| REQ-067 | X | Chunk attribution: which context supports each answer sentence. |

## 7. Agent evaluation
Agent Scorers read the Trajectory the Subject returns. Without one they are Not Applicable.

| ID | P | Requirement |
|---|---|---|
| REQ-070 | M | Tool call correctness against `metadata.expected_tools`, counting repeated calls; unordered or strict order (longest common subsequence / expected); pass 0.8; reports missing and extra. An empty expected list means no tool may be called. |
| REQ-071 | M | When `metadata.expected_args` is given, arguments of matched calls are checked and mismatches fail the Score. |
| REQ-072 | M | Trajectory efficiency from model iterations, tool calls against the expected number, redundant calls and tool errors; an optimal trajectory scores 1.0; pass 0.5. Honours `max_iterations` (default 10, per-case override) and max tool calls (default 5). |
| REQ-073 | M | Multi-turn coherence Judge (contradiction, repetition, context loss, goal drift, logical flow), pass 0.7, listing issues. |
| REQ-074 | M | Task completion Judge on the 1, .75, .5, .25, 0 scale, pass 0.75. |
| REQ-075 | M | Expected tools unknown to the agent's tool list mark the case stale: excluded from scoring and reported. Infrastructure tool errors are separated from agent errors and not penalised. |
| REQ-076 | M | Report tokens and cost per Trajectory and flag those over a per-request budget. |
| REQ-077 | M | Report Pass Rate by `metadata.category`. |
| REQ-078 | X | (Built for suites as REQ-208..211.) User simulator for multi-turn cases, subtask completion, agent profiler, trajectory comparison. |

## 8. Regression, gating and prompts
| ID | P | Requirement |
|---|---|---|
| REQ-080 | M | Save a Report as Baseline. Cases are matched by a stable identity derived from the whole input (or an explicit case id). |
| REQ-081 | M | Compare a Report with the Baseline: Regression on any metric dropping more than Tolerance, any new failure, or a Scorer that disappeared. List metric deltas, new failures and new passes. |
| REQ-082 | M | A missing Baseline, or one from a different Dataset or version, is an explicit error and never a silent pass. |
| REQ-083 | M | Markdown report: counts, Scorer averages, regression analysis, up to 10 new failures and passes, up to 20 failed cases collapsed; a plain-language summary mapping Tags to scenarios and Scorers to quality dimensions. |
| REQ-084 | M | Gate: fail on Regression, Pass Rate below minimum (default 0.8), or an unreliable Run. The gate applies when a Baseline or a minimum Pass Rate is given. An unreliable Run cannot be saved as a Baseline. Exit codes: 0 pass, 1 gate failed, 2 usage or configuration error. |
| REQ-085 | M | Gate presets: pre-merge (deterministic only), nightly (with Judges), release (consensus Judge, tolerance 0.02, zero new failures, lists the five lowest-scoring passing cases for human review). Against a Baseline, Scorers a preset leaves out are ignored and the Baseline's case outcomes are worked out again without them. A failed gate names the causes of a Regression. |
| REQ-086 | M | Measure variance over repeated Runs (default 3) and suggest a Tolerance. Flag cases that flip between passing and failing. |
| REQ-087 | M | Compare two Subjects on one Dataset: per-Scorer and latency deltas, flipped cases side by side; a winner is declared only when at least 3 cases flip in net. |
| REQ-088 | M | Prompt registry: immutable Prompt Versions with author, changelog and eval Pass Rate; load current or named; history. |
| REQ-089 | M | Ship a GitHub Actions example (fast checks, then full eval with PR comment, then weekly dashboard) and a pre-commit example, both invoking the real CLI. |

## 9. Human annotation
Annotation scores are entered and stored on the 1..5 scale.

| ID | P | Requirement |
|---|---|---|
| REQ-090 | M | Create a Batch from failures, from Scorer disagreement (spread at least 0.3, largest first), or by random sample; default mix 70% failures, 30% passes; at most 50 items, with stable case identity. |
| REQ-091 | M | Annotate in the terminal: score, optional label and reasoning, skip, quit. Each answer is saved immediately. Resuming skips only what this annotator has done, so two people can annotate one case. |
| REQ-092 | M | Track completion; a Batch is complete only when every item has an Annotation. Export and import as JSON with full provenance. |
| REQ-093 | M | Agreement report: exact and within-one rates, mean spread, Cohen's kappa (pass = 3 or more, same two annotators), problem cases (spread over 2 points), against targets within-one > 80%, mean spread < 1.5 points, problem cases < 10%. |
| REQ-094 | M | Turn Annotations into calibration cases (REQ-057) and into Golden Dataset candidates (average at least 4, spread at most 2 points, two or more annotators, Expected present). |
| REQ-095 | M | Hide Gold Questions (10-20%) in Batches, report each annotator's agreement with them, and flag those under 75%. |
| REQ-096 | X | Guided annotation: show automated Scores, record overrides, report override rate per Scorer. |

## 10. Production
The harness is a library here; routing live traffic belongs to the host application.

| ID | P | Requirement |
|---|---|---|
| REQ-100 | M | Guardrails return allow, modify or block with reason and latency: profanity (whole words), length (block, or truncate within the limit), PII for email, phone, SSN and card (redact or block), topic keywords. No model calls. |
| REQ-101 | M | A Guardrail pipeline runs in order, passes modified text onward, stops at the first block, returns empty output when blocked, and records every trigger. A crashing Guardrail blocks. |
| REQ-102 | M | Sample requests deterministically by request id at a configured rate (default 5%), or at different rates per stratum. |
| REQ-103 | M | Scrub PII from input and output before a Sample is stored. Scorer failures are recorded and never reach the host request. |
| REQ-104 | M | Stored Samples older than the retention period (default 30 days) are deleted automatically. |
| REQ-105 | M | Quality Windows hold sample count, per-Scorer averages and Pass Rate (share of passing Samples). Alerts need at least 20 Samples (configurable); default Pass Rate threshold 0.8. Keep trend history. |
| REQ-106 | M | Layered alerting: daily digest; warning when the 4 h window breaches but the 24 h does not; critical when the 24 h window breaches in two consecutive windows. Alerts are logged with an outcome (real, transient, false alarm). |
| REQ-107 | M | For a critical Alert, list the lowest-scoring Samples and compare input characteristics with a baseline window. |
| REQ-108 | M | Shadow Comparison and canary check: promote or roll back decision from both sets of Scores, refusing to decide under 200 Samples. |

## 11. Cost
| ID | P | Requirement |
|---|---|---|
| REQ-110 | M | Record every model call (Subject and Judge): purpose, model, tokens, cost, case. Report totals by Scorer, model and purpose. |
| REQ-111 | M | Cost is the Model Runner's reported figure, else an estimate from a configurable price table, else shown as unknown. Never an invented default rate. |
| REQ-112 | M | A budget stops a Run before starting further cases once reached; the Report is marked incomplete and cannot pass a Gate. |
| REQ-113 | X | Compare cost, time and Pass Rate across run configurations; recommend one within a budget. |

## 12. Experiments and migration
| ID | P | Requirement |
|---|---|---|
| REQ-120 | M | Record Experiments: id, description, time, Prompt Version, model, Pass Rate, Scorer averages, regression flag, notes. Show history and the best Experiment on the same Dataset Version. |
| REQ-121 | M | Saving a new Baseline is an explicit action, never a side effect of running. |
| REQ-122 | M | Migration check of old against new Subject: safe only if Pass Rate and every Scorer average are within Tolerance; list regressed and improved cases, latency and cost. |
| REQ-123 | X | Sprint summary: Pass Rate trend per Tag, best and worst categories. |

## 13. Interfaces, dashboard and portability
| ID | P | Requirement |
|---|---|---|
| REQ-130 | M | A CLI installed as `evalkit`, with `validate <dataset>` and `run <dataset>` with Subject, Scorer selection, `--golden`, `--save-golden`, `--output text\|markdown`, `--min-pass-rate`, `--length-max`. Default Scorers: ExactMatch and Contains. |
| REQ-131 | M | CLI `compare <a> <b>` reports each Dataset's stats and the case-level differences. |
| REQ-132 | M | CLI commands for Subject comparison, dataset registry, annotation, calibration and dashboard. |
| REQ-133 | M | Self-contained HTML dashboard from saved Reports: latest metrics, Pass Rate trend, Scorer breakdown, failed cases, regressions highlighted, past 4 weeks by default. All content is escaped. |
| REQ-134 | M | The dashboard also shows Quality Windows, Alert history and the five lowest-scoring Samples per window. |
| REQ-135 | M | A public library API exposing Datasets, Scorers, Runs, Judges, gating and Experiments, versioned semantically. |
| REQ-136 | M | Datasets, Annotations, per-case results and Scorer configurations are all exportable as JSON. |
| REQ-137 | M | Documentation: quickstart, Scorer cookbook, annotated dataset template, annotation guideline template. |

## 14. Case study
| ID | P | Requirement |
|---|---|---|

## 15. Agent Subjects: own code and AgentCore
| ID | P | Requirement |
|---|---|---|
| REQ-150 | M | A documented, language-neutral JSON format for a Trajectory (steps, tool calls with arguments, result, latency, error and error origin, iterations, usage), validated on receipt. A malformed Trajectory makes the case errored. |
| REQ-151 | M | A Trajectory recorder that wraps an agent's tool functions and produces the REQ-150 format. |
| REQ-152 | M | AgentCore Runtime Subject: invoke a deployed agent by ARN and optional qualifier, a fresh session per case, a configurable mapping from case input to request payload, streaming and non-streaming replies. Invocation failures are typed errors. |
| REQ-153 | M | The AgentCore Subject reads the Trajectory from the agent's reply when the agent includes it (REQ-150). Otherwise agent Scorers are Not Applicable. |
| REQ-154 | M | The AgentCore Subject can instead build the Trajectory from the agent's OpenTelemetry spans in CloudWatch, waiting a bounded time for them to arrive; missing spans make the case errored. Built after REQ-153. |

## 17. AgentCore showcase
| ID | P | Requirement |
|---|---|---|
| REQ-170 | M | An Eval Case may hold several Turns, sent in one session. The last reply is scored, and the Trajectory covers all Turns. |
| REQ-171 | M | A deployable example support agent on AgentCore Runtime with a model loop, read and write tools, policy retrieval, short-term memory, a guardrail and OpenTelemetry tracing, defined by one CDK stack of its own. |
| REQ-172 | M | Documented span names and attributes from which REQ-154 reads tool calls, arguments, results, errors, retrieved contexts, iterations and token usage. |
| REQ-173 | M | One command evaluates the deployed example with a dataset of about 15 cases; a weak and an improved version are compared through the gate with an HTML report; a guide explains how to do the same for another agent; the stack can be destroyed. |
| REQ-174 | S | The console report lists only the scorers that failed or errored for a failing case. |

## 16. Skill evaluation
The Subject is a coding agent with the skill installed. The first Agent Runner is `claude` headless; opencode and Copilot CLI may follow, behind the same interface. The `claude` event format was checked by real runs (2.1.336); the others have not been.

| ID | P | Requirement |
|---|---|---|
| REQ-160 | M | For each case, create a new working folder, install the skill and fixture files, run the agent CLI headless with a timeout, and turn its JSON events into a Trajectory. The user's own skill and agent configuration must not leak into the run. |
| REQ-161 | M | Report whether the skill loaded, scored against whether the case expects it to, including unrelated requests that must not trigger it. If the CLI does not reveal skill loading, this is Not Applicable. |
| REQ-162 | M | Outcome Scorers on the working folder: file exists, file contains, command succeeds. |
| REQ-163 | M | Compare runs with and without the skill, or between two versions of it (REQ-087). |
| REQ-164 | M | Repeat each case a configurable number of times (default 3) and report the pass fraction per case. |
| REQ-165 | M | Agent commands run with an explicit permission allowlist. Documentation states that a working folder is not a sandbox. |

## 18. Eval suites
A Suite is a TypeScript file that imports the Harness, written the way a unit test is. Its checks are Pass or Fail and are grouped by Failure Mode. Sections 1 to 17 are unchanged for `evalkit run <dataset>`.

| ID | P | Requirement |
|---|---|---|
| REQ-180 | M | `evalkit run <file>.eval.ts` runs the Suite the file exports: an id, a Target, Eval Cases, Failure Modes, Assessors and thresholds. The file imports from `evalkit`. |
| REQ-181 | M | Every Assessor names exactly one declared Failure Mode and no two share one. Duplicate ids, unknown ids and a missing skill folder are errors before any model or agent is called. A Failure Mode without an Assessor is a warning. |
| REQ-182 | M | An Assessor yields Pass, Fail, Not Applicable or an error, with a reason. Verdicts of different Failure Modes are never averaged. |
| REQ-183 | M | Each case runs for a number of Trials (default 1, `--trials`); `--case` selects cases. The configured spending limit covers the whole command, and an incomplete run fails the gate. |
| REQ-184 | M | Per Failure Mode, report passes, scored trials, pass rate and a 95% bootstrap interval that resamples cases. Errors count as not passed; Not Applicable is left out. |
| REQ-185 | M | With `--gate`, a thresholded mode fails below `minPassRate`, with fewer Trials than `minTrials`, or with nothing scored. Modes without a threshold are reported and never block. |
| REQ-186 | M | With `--baseline <report>`, a mode whose baseline rate is above the current interval is a regression and fails the gate; a smaller drop is reported as within noise. |
| REQ-187 | M | A judge Assessor asks for one Pass or Fail against the mode's definitions, retrying once on an unreadable reply. Without a validation that allows gating (REQ-195), a threshold on a judged mode makes `--gate` refuse to run, and a judge model equal to the Target's model does too. |
| REQ-188 | M | Targets: a coding agent (`claude`) with optional skill and repo folders, a function or Subject of the user's own, and an AgentCore runtime. Folders are relative to the Suite file. |
| REQ-189 | M | Common checks are ready made, and any Scorer can be used as a check, so a Suite need not rewrite them. A judge Assessor may be limited to some cases. |
| REQ-190 | S | `evalkit label <file.eval.ts> --mode <id> --from <result.json>... --annotator <name>` collects a person's Pass, Fail or defer on saved outputs without showing the judge's verdict. Each answer is appended at once to a labels file beside the Suite, with the output it was given for. A correction is a new line that supersedes the old one; AI-assisted labels are never used. Result files keep the retrieved contexts, so a person sees what the judge saw. |
| REQ-191 | S | Labelled cases are split into train (15%), dev and test (42.5% each), balancing Pass and Fail. All trials of a case share a split, the split is saved, and later cases never move earlier ones. Dev and test each need 30 Pass and 30 Fail; otherwise nothing is judged and the shortfall is stated. Records on which annotators disagree are left out and counted. |
| REQ-192 | S | A judge is shown up to 4 examples (2 Pass, 2 Fail) from the train split. Train cases are left out of that mode's results. |
| REQ-193 | S | `evalkit validate-judge <file.eval.ts> --mode <id> --dev` reports the true pass rate, true fail rate, disagreements and stability over 3 to 5 reruns, and warns below 0.9 stability. A judge error counts as a disagreement. The spending limit applies and an incomplete validation records nothing. |
| REQ-194 | S | `--freeze` judges the test split once and saves a validation record: judge model, provider, prompt fingerprint, examples used, rates, test verdicts and date. Running it again needs `--retest`, and retests are counted. |
| REQ-195 | S | A validation is current when model, provider and prompt (definitions and examples) are unchanged and it is at most 28 days old. A judge may gate only with a current validation where both rates reach 0.8 (configurable per judge) and TPR + TNR - 1 is at least 0.05. |
| REQ-196 | S | A validated judge's mode reports the corrected pass rate (Rogan-Gladen, clipped to 0..1) beside the observed one, with a 95% bootstrap interval over run cases and test labels. No correction is applied when model or prompt changed, or the judge is near chance. Thresholds and regressions use the corrected rate. |
| REQ-197 | S | A judge model given as an alias (such as `sonnet` or `latest`) is refused. |
| REQ-198 | S | A result file keeps each Trial's trace: the agent's messages and tool calls in order, with results, plus its cost. A long tool result is cut and says how much was cut. |
| REQ-199 | S | `evalkit review export <file.eval.ts> --task open_coding\|gold [--mode <id>] --from <result.json>...` writes a queue of self-contained review items (`evalkit.review-item/v1`) in random order. Queues are blind: they carry no check or judge verdicts. Gold queues are for one judged Failure Mode and hold only the cases its judge applies to. |
| REQ-200 | S | `evalkit review serve <queue.jsonl> --annotator <name>` serves a local review page: request, trace, answer and files, Pass, Fail, Defer, Next and Back keys, a note, the first failing step and progress. `GET /queue` returns the items and `POST /labels` accepts `evalkit.label/v1` events, appended beside the queue. It listens on this computer only, rejects other origins and shows trace content as text. |
| REQ-201 | S | `evalkit labels ingest <file.eval.ts> --queue <queue.jsonl> <labels.jsonl>...` merges labels after checking item, record and Failure Mode ids, that blind and gold labels are not AI-assisted, and that corrections name an earlier label. A file with any invalid line is not merged; the error names the line. Gold labels become the judge's labels (REQ-191). Serving applies the same checks. |
| REQ-202 | S | A coding agent target may ask for `shell: 'sandboxed'`: commands run on this computer inside the agent's OS sandbox, without network, home-folder reads, writes outside the trial folder and the agent's temp folder, or a way to run outside the sandbox. A run fails if the sandbox cannot start. Environment variables that look like secrets are withheld. Review items carry the SKILL.md under test, and the page says when no skill was loaded. |
| REQ-203 | S | The review server has a second page for grouping the notes of failed traces into candidate failure modes: create, name, define, merge and empty groups, and move notes between them. The draft is saved beside the queue. Nothing becomes a failure mode until a person accepts: accepting needs a unique snake_case id, a title, Fail and Pass definitions and at least one note in every group, and writes `failure-modes.json` with each group's example records and count. No model proposes groups. |
| REQ-204 | S | An open-coding queue holds, by default, every Trial that failed or errored a check or judge, plus randomly chosen other Trials making up about a fifth of the queue (at least one when any exist). `--select all` takes every Trial. Gold queues always take every Trial, since choosing by verdict would bias the judge's measurement. The page does not say why a trace is in the queue. |
| REQ-205 | S | `review serve` renders any queue that follows `evalkit.review-item/v1`, whoever made it: message, tool call, tool result, question, answer and skill-loaded steps; case input as text, messages or the Suite form; an optional case; any artifact, shown as labelled text when the page has no special view. Unknown fields are kept. `apply_modes` queues are refused, as the page cannot label them. |
| REQ-206 | S | JSON Schemas for review items and labels ship in `schemas/`, generated from the definitions the server checks. |
| REQ-207 | S | `evalkit review check <queue.jsonl> [labels.jsonl]...` reports every line that breaks the schema or the label rules, with file and line, and exits 1 if there is any. |

| REQ-208 | S | A case may carry `input.simulatedUser` (goal, facts, optional persona and `maxTurns`, default 6). The suite names the `simulator` model. The harness sends `userMessage` as the user's opening message, then lets a model play the user: it answers what the agent asks from the given facts only, says it is not sure about anything else, and says it is done when the goal is met. The agent's reply is the last one. Simulator model calls count in the cost. |
| REQ-209 | S | If the simulated user still wants to continue after `maxTurns`, the Trial records `turn_limit`, not `goal_met`. `checks.goalReached()` fails it. A target that cannot hold a conversation, or a simulated user whose model fails, makes the Trial an error. |
| REQ-210 | S | A conversation is saved with every user and agent message in order, the turn count and how it ended. The review page shows both sides and whether the turn limit was hit. |
| REQ-211 | S | Any agent can take part by offering `converse()`; the first targets are `claude` headless (one session continued across turns), AgentCore (one session; tool calls read from traces once, then split by turn) and `subject`. VS Code and opencode are not built. |

| REQ-212 | S | `evalkit run <file>.eval.ts --markdown <file>` also writes the failure mode table, the gate result and the failed checks as markdown, to be posted as a pull request comment. |

| REQ-213 | S | A GitHub Actions pipeline: `ci.yml` runs `pnpm verify` on every pull request. AWS access for evals is a role assumed with OIDC, created from `infra/github-actions-bedrock.yml`, never stored keys. Pull requests from forks do not run it. |
| REQ-214 | S | The README documents the CLI, the result, review item and label schemas, and how to build a custom review interface, each with a worked example that runs. `examples/custom-reviewer/` holds a review web page (a small server and one page) whose labels `review check` accepts and a converter from another tool's trace to a review queue. |
| REQ-215 | S | `AGENTS.md` points coding agents to the README sections for using evalkit and building a custom review interface, and tells them never to write labels for a person. A test keeps its links valid. |
| REQ-216 | S | `targets.headlessAgent({ instructions })` gives the headless agent its role as a system prompt on every turn, because restricted mode ignores a `CLAUDE.md` in the repo folder. The multi-turn `claude` path was run for real on 2026-12-06 (about $0.01 a run) before its example was removed. |
| REQ-217 | S | `targets.headlessAgent({ harness: 'bedrock', model })` runs a Bedrock model as an agent in the case's folder: a Converse tool loop with Read, Write, Edit, Glob and Grep confined to that folder (never outside it by `..`, an absolute path or a symbolic link), a Skill tool that returns the skill's instructions and sets `skillLoaded`, the instructions as system prompt, sessions for conversations, a cap of 25 model calls, a token budget priced from `prices`, retries on throttling, and no shell. Its trajectory has the same shape as the claude harness's. |
| REQ-218 | S | A suite using the bedrock harness runs through the real CLI wiring with a skill, writes files, is judged by the same checks as the claude harness, records tokens and cost, and fails the gate when a failure mode fails. |
| REQ-219 | S | `eval.yml` runs the skill example (Nova Pro agent, Nova 2 Lite judge, 3 trials) and the AgentCore example (against its deployed runtime, whose ARN is a repository secret) for every pull request from this repository, each with `--gate`; the second still runs when the first fails its gate. It posts both failure mode tables as one comment that later runs update, and keeps the saved results. It gates skill_misfired, edited_source, wrong_answer and rules_ignored; tests_fail and the unvalidated judge are reported only. The CI role (`infra/github-actions-bedrock.yml`) may call only the Nova models the examples use, invoke runtimes named evalkit_support_agent-* and read the aws/spans log group. Pull requests from forks and other users never get the role. |

Not planned yet: failure-mode discovery and review tools, an HTTP target, a container sandbox, opencode and Copilot targets, production scoring.

## Out of scope

| Item | Reason |
|---|---|
| Embedding similarity, embedding pre-filter | Agreed |
| Langfuse, Braintrust, DeepEval bridges (JSON export stays) | Agreed |
| Python and SQL syntax scorers (replaced by REQ-047) | Agreed |
| Provider batch-pricing APIs | **Proposed**: neither first Model Runner path needs it |
| Language-match Guardrail | **Proposed**: mentioned only in passing; needs language detection |
| External dataset storage such as S3 | **Proposed**: files in the repository suffice |
| Training classifiers from Annotations | **Proposed**: not a harness feature |
| Team practice (maturity model, SLAs, recruiting, tool-selection advisor) | Not software |

## Design decisions

Where an obvious implementation would be defective, the harness implements the intent.

| ID | Obvious behaviour | Harness behaviour |
|---|---|---|
| D-01 | A Scorer with no Expected scores 0, and empty lists score 1 | Not Applicable |
| D-02 | Failed scorers, judges and unparseable replies become 0, 0.5 or 3 | Scorer Error |
| D-03 | A failed Subject call yields an empty output that is still scored | Case errored, not scored |
| D-04 | Pass is mean score alone; threshold is 0.5 in code, 0.7 in config | 0.7, plus optional required Scorers |
| D-05 | ContainsAll passes at half | Passes only when all are found |
| D-06 | JsonMatch compares lowercased strings | Compares values and types |
| D-07 | JSON schema accepts booleans as numbers, ignores unknown keywords | Rejects both |
| D-08 | Dataset versions can be overwritten; checksum never checked | Immutable and verified |
| D-09 | Baseline keyed by first 100 characters; missing Baseline passes | Whole-input identity; error |
| D-10 | Prompt comparison declares a winner on any difference | Needs 3 net flips, as the prose says |
| D-11 | RAG and agent Scorers read results from case metadata | Read them from the Subject's result |
| D-12 | No-tool cases pass whatever is called; repeats collapse | Extra calls fail; repeats counted |
| D-13 | Efficiency penalises any iteration; max tool calls unused | Optimal scores 1.0; limit honoured |
| D-14 | Annotations mix 0..1 and 1..5; second annotator blocked; skips mark completion; quit loses work | One scale; per-annotator; accurate status; saved per answer |
| D-15 | Case ids come from list position | Stable identity |
| D-16 | Monitor "pass rate" is a mean of averages | Share of passing Samples |
| D-17 | Truncation exceeds the length limit; profanity matches inside words | Within limit; whole words |
| D-18 | Score cache ignores input, configuration and model | All are part of the key |
| D-19 | Unknown model cost is guessed; judge costs are never captured | Unknown stays unknown; every call recorded |
| D-20 | Budget-truncated runs report like complete ones | Marked incomplete |
| D-21 | Migration safety checks Pass Rate only | Every metric, as the prose says |
| D-22 | CLI without a Subject evaluates a placeholder; workflow calls a missing entry point | Usage error; examples use the real CLI |
| D-23 | Dashboard HTML is unescaped | Escaped |
| D-24 | 30 s model timeout | 120 s, since headless CLI calls are slow |
| D-25 | A case study that reports 99% on 30 cases (not attainable) and ignores expected tools | Example reports real numbers and scores tool use |
| D-26 | Judge passes at 3.0 out of 5 (0.6) | Passes at 3.5, matching the 0.7 case threshold |
| D-27 | Judges get 1024 output tokens | 4096, so reasoning models can still answer |

## Changelog

- 2026-12-03: Added. First draft of all requirements and design decisions.
- 2026-12-03: Added REQ-150..154 and REQ-160..165. Reason: the harness will be used on the user's own agents (likely AgentCore applications) and on skills for Copilot or opencode.
- 2026-12-03: Decided. Model Runner stays text completion only.
- 2026-12-03: Changed REQ-084. Reason: settled when the gate applies, and that an unreliable Run must not become a Baseline.
- 2026-12-03: Changed REQ-130. Reason: the command is named `evalkit`.
- 2026-12-03: Changed REQ-030. Reason: the config file is named after the command.
- 2026-12-03: Added. REQ-015, 016, 050..058 are built. Calibration is saved as `calibration.json` in the golden folder and the latest one is used for drift warnings.
- 2026-12-03: Added. REQ-070..074, 077, 150, 151 are built; REQ-075 only in separating infrastructure errors from agent errors. REQ-076 is not built.
- 2026-12-03: Changed REQ-051 and added D-26. Reason: with the pass score at 3.0, a judge could pass an answer whose case then failed the 0.7 threshold.
- 2026-12-03: Added. REQ-152 and 153 are built. Agent invocations are never retried, unlike model calls, so an agent's actions are not repeated. OAuth inbound auth is not supported.
- 2026-12-03: Added. REQ-013 and 014 are built; added D-27. Newer Claude models on Bedrock refuse temperature.
- 2026-12-03: Deferred. Skill evaluation (REQ-160..165) is left for future work at the user's request.
- 2026-12-03: Added. REQ-060..066 are built. Faithfulness extracts and verifies claims in one judge call. Diagnosis counts only cases scored on both retrieval and generation.
- 2026-12-03: Added. REQ-076 and 110..112 are built. Budgets count known and estimated cost only, and cases already running may overshoot.
- 2026-12-03: Added. REQ-028 and 029 are built. Only scorers that call a model are cached; --no-cache turns caching off.
- 2026-12-03: Added. REQ-005..007 and 131 are built; registry versions are referenced as registry:<name>[@<label>].
- 2026-12-03: Added. REQ-085..088 are built; variance is measured with run --repeat, and subjects are compared from two saved reports.
- 2026-12-03: Added. REQ-090..095 are built. Agreement with a gold question means within one point. REQ-096 is not built.
- 2026-12-03: Added. REQ-100..108 are built as a library with a monitor command. PII redaction is pattern based; the file store assumes one writing process.
- 2026-12-03: Added. REQ-120..122 and 132..134 are built. A baseline is only saved by --save-golden. The dashboard marks a possible regression when pass rate falls from the previous run on the same dataset version.
- 2026-12-03: Added. REQ-089, 135..137, 140 and 141 are built. Export is the JSON files the harness already writes.
- 2026-12-03: Added. The rest of REQ-075 is built: a Trajectory may declare availableTools, and cases expecting others are stale. Costs of stale cases are not in the Report totals.
- 2026-12-03: Added REQ-170..174. Reason: the user asked for a deployed AgentCore example that shows how to evaluate an agent, reading evidence from CloudWatch traces.
- 2026-12-03: Added. REQ-154, 170 and 172 are built. Turning on traces ignores any trajectory in the reply. Cases wait for their own traces while running, and latency excludes that wait. The span contract is in src/subjects/spans.ts.
- 2026-12-04: Added. REQ-171 and 173 are built and were run on real AWS, except destroying the stack, which has not been tried yet.
- 2026-12-04: REQ-173 destroy step run: the stack, runtime, memory and guardrail were removed. Code packages in the CDK assets bucket and the runtime's log group remain, as the example README says.
- 2026-12-04: Changed REQ-085. Reason: pre-merge always failed against a Baseline that had judge scores, and the message did not say why.
- 2026-12-04: Changed section 16. Reason: the user chose `claude` on this computer as the first agent for skill evaluation, with opencode and Copilot later. Command checks in REQ-162 are postponed until there is a real sandbox.
- 2026-12-04: Built REQ-160..165 with `claude` headless. REQ-162 adds `test_rules` and `tests_pass`; the latter runs the tests the agent wrote under Node's permission model (Node 25 or later). General command checks and linting are not built. Reason: the user asked for running unit tests, with minimal cost.
- 2026-12-04: Changed REQ-160: a case may name a `repo` folder beside the dataset, loaded as its fixture files. Reason: the user wanted the skill evaluated on a sample repository, not source strings inside JSON.
- 2026-12-04: Changed REQ-162: added `files_unchanged`. Reason: in a real run the agent edited the code it was asked only to test, and no check failed.
- 2026-12-04: Added REQ-180..190. Reason: the user wants evals written as TypeScript files, like unit tests, with Pass/Fail checks gated per failure mode.
- 2026-12-04: Built REQ-180..189 and converted the three examples. The skill suite was run for real with `claude`; the AgentCore suite only loads and its target was tried against a local stand-in. REQ-190 is not built.
- 2026-12-04: Replaced REQ-190 with REQ-190..197 and changed REQ-187. Reason: judge validation was designed from the user's handoff spec. Splits are by case, not by record (docs/adr/0005). Reviewer UI, taxonomy, annotator agreement and a leakage scan are not planned in this stage.
- 2026-12-04: Added REQ-198..201. Reason: the user wants to review skill traces in a page that follows their label protocol. Custom reviewer scaffolds, annotator agreement, the 50/30/20 mix and the new-themes count are not built.
- 2026-12-04: Added REQ-202. Reason: without a shell, reviewed traces failed mainly because the agent tried a disabled tool. General command checks (REQ-162) are still not built.
- 2026-12-04: Added REQ-203. Reason: the user wants to categorise traces in the browser. Suites define failure modes in TypeScript, so accepting writes JSON and does not edit the suite.
- 2026-12-04: Added REQ-204 and changed what REQ-199 queues by default. Reason: the user does not want to review most successful Trials. Random ones stay, because checks miss failures.
- 2026-12-04: Added REQ-205..207. Reason: the user wants one review page for traces from other producers, mainly VS Code and AgentCore. Converters from their own trace formats are not built.
- 2026-12-06: Added REQ-208..211. Reason: the user wants agents that ask questions back to be evaluated. The simulated user is for suites only; the older dataset path keeps scripted earlierTurns. Simulated users cooperate more than real ones, so such cases should be tagged `synthetic`. Fact-leak checks and option-ID answers are not built.
- 2026-12-06: Added REQ-212. Reason: the user wants a pipeline that shows suite results on a pull request.
- 2026-12-06: Added REQ-213. Reason: the user wants to show the harness gating in CI with Bedrock as the model provider.
- 2026-12-06: Added REQ-214 and REQ-215. Reason: the user wants others to learn from and contribute to the repository, and coding agents to find the manual.
- 2026-12-06: Added REQ-216. Reason: a real `claude` conversation showed the agent never saw the repo's CLAUDE.md, so a role could not be set.
- 2026-12-07: Removed REQ-140 and REQ-141 (the offline support-agent example). Changed REQ-213 (the returns-desk PR eval is gone; running the two examples in CI will be a new requirement). Reason: the user wants exactly two examples, skill-eval and agentcore-support-agent, plus the custom-reviewer showcase.
- 2026-12-07: Added REQ-217 and REQ-218. Reason: Bedrock refuses Anthropic models for the user's AWS account, so the skill example needs an agent that runs on Nova to be evaluated in CI.
- 2026-12-07: Added REQ-219. Reason: the user wants the skill example to run in CI; Claude is unavailable on Bedrock for the account, so it runs on Nova.
- 2026-12-07: Changed REQ-219 to cover the AgentCore example as well. Reason: the user wants both examples to run locally and in CI.
