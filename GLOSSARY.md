# Glossary

## Core

**Harness**: This product: the tool that evaluates a Subject with Suites.
_Avoid_: framework, toolkit; using "harness" for a model backend or an agent

**Subject**: The thing being evaluated: a prompt, a retrieval pipeline, an agent.
_Avoid_: system, system under test, harness

**Simulated User**: A model that plays a person with a goal and a set of facts, answering the agent's questions so a conversation can be evaluated. It answers only from its facts.
_Avoid_: user bot, fake user

**Model Runner**: A backend that completes a prompt, used by a Subject or by a Judge.
_Avoid_: provider client, harness, runner

**Skill**: A packaged set of instructions a coding agent may load when a request calls for it. Evaluating a Skill means evaluating an agent that has it installed.

**Agent Runner**: A coding agent that works on a request inside a folder, possibly using tools and a Skill.
_Avoid_: Model Runner (which only completes a prompt), harness

**Eval Case**: One input to a Subject, with an optional Expected output, metadata and Tags.
_Avoid_: test case, example, row

**Turn**: One user message to a Subject and its reply. An Eval Case may hold several Turns in one conversation; the last reply is the one scored.
_Avoid_: round, step

**Expected**: The reference output for an Eval Case.
_Avoid_: ground truth (reserved for retrieval), answer key

**Tag**: A label on an Eval Case used to filter, sample and break down results.

**Dataset**: A named collection of Eval Cases.
_Avoid_: suite, test set

**Dataset Version**: An immutable, labelled snapshot of a Dataset with a changelog entry.

**Run**: One evaluation of a Subject by a Suite, over its Eval Cases and Trials.
_Avoid_: runner, execution, job

## Scoring

**Scorer**: A named check that judges one output and yields a Score.
_Avoid_: metric, assertion, evaluator

**Score**: What a Scorer yields for one output: a value from 0 to 1 with a pass mark and a reason, or Not Applicable.

**Not Applicable**: A Scorer had nothing to check for this Eval Case. It is neither a pass nor a failure.
_Avoid_: skipped, vacuous pass

**Pass Rate**: The share of Trials that passed one Failure Mode, with a 95% interval.

**Judge**: An Assessor that asks a Model Runner to answer Pass or Fail for one Failure Mode.
_Avoid_: LLM-as-judge, grader

**Trajectory**: The ordered steps and tool calls an agent Subject took to reach its answer.
_Avoid_: trace

**Retrieved Context**: A passage a retrieval Subject fetched to answer a query.
_Avoid_: chunk, document

**Faithfulness**: The share of an answer's claims supported by its Retrieved Contexts.

## Suites

**Suite**: A named evaluation written as code: a Target, Eval Cases, Failure Modes, Assessors and thresholds.

**Target**: A description of the Subject a Suite runs. In the Suite API a coding agent is chosen with the word `harness`; that is the one place "harness" means an agent.

**Failure Mode**: One kind of mistake a Subject makes, with what failing and passing look like. Each is judged, reported and gated on its own.

**Assessor**: A check bound to one Failure Mode that answers Pass or Fail, by code or by a Judge.
_Avoid_: using Scorer for it (a Scorer yields a value that may be averaged)

**Label**: A person's Pass or Fail on one saved output for one Failure Mode.
_Avoid_: Annotation (the 1 to 5 judgement of the Dataset workflow)

**Split**: The part of the labelled cases a judge may use: train (examples), dev (tuning) or test (measuring).

**Validation**: The recorded measurement of a judge against Labels on the test Split.
_Avoid_: calibration (the Dataset workflow's measure for scaled judges)

**True Pass Rate / True Fail Rate**: The share of human Passes the judge passed, and of human Fails it failed.

**Corrected Pass Rate**: A judge's observed pass rate adjusted for its two true rates.

**Trial**: One attempt at one Eval Case. Agents vary, so a case is tried several times.

## Improvement and gating

**Baseline**: A saved Suite result that later Runs are compared against.
_Avoid_: golden results, golden

**Regression**: A Failure Mode whose Pass Rate fell below its Baseline by more than the noise, or by more than 2 points in a release Run.

**Gate**: A set of conditions a Run must meet for a change to proceed: a threshold per Failure Mode, enough Trials, no Regression.

**Experiment**: A recorded Run made to test one change.

**Prompt Version**: An immutable, labelled prompt text with a changelog entry.

## Production

**Guardrail**: A synchronous check that allows, modifies or blocks an output before delivery.

**Sample**: A production request chosen for assessing after delivery.

**Quality Window**: The Pass Rate of each Failure Mode over the Samples of one span of time.

**Alert**: A signal that a Quality Window breached a threshold.

**Shadow Comparison**: Scoring a candidate Subject on real requests without delivering its output.
