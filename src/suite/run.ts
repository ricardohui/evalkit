import type { ModelRunner } from '../model-runners/model-runner.ts';
import type { Provider } from '../cli/config.ts';
import { priced, type PriceTable } from '../runners/pricing.ts';
import type { Usage } from '../types.ts';
import { modeResult, type Judgement, type ModeResult } from './aggregate.ts';
import type { Assessor, EvalRecord, Suite, SuiteCase } from './define.ts';
import { createHash } from 'node:crypto';
import type { ScoreStore } from '../scorers/cached.ts';
import { judge, promptHash } from './judge.ts';
import type { PreparedTarget } from './targets.ts';
import { talk } from '../simulator/conversation.ts';
import { DEFAULT_MAX_TURNS, simulatedUser } from '../simulator/simulated-user.ts';
import type { SubjectFailure, SubjectResponse } from '../subjects/subject.ts';
import { failure, success, type Result } from '../result.ts';
import { shown } from './validation/evidence.ts';
import type { Example } from './validation/examples.ts';
import type { Standing } from './validation/record.ts';

export type TrialResult = {
  readonly caseId: string;
  readonly input: string;
  readonly trial: number;
  readonly latencyMs: number;
  readonly judgements: readonly Judgement[];
  readonly error?: string;
  readonly output?: string;
  readonly contexts?: EvalRecord['contexts'];
  readonly trajectory?: EvalRecord['trajectory'];
  readonly costUsd?: number;
  readonly files?: EvalRecord['files'];
  readonly skillLoaded?: boolean;
  readonly conversation?: EvalRecord['conversation'];
  readonly usage: readonly Usage[];
};

export type SuiteResult = {
  readonly suiteId: string;
  readonly startedAt: string;
  readonly target: { readonly label: string; readonly model?: string; readonly prompt?: string };
  readonly dataset?: string;
  readonly cases: number;
  readonly trialsPerCase: number;
  readonly trials: readonly TrialResult[];
  readonly skippedForBudget: number;
  readonly modes: readonly ModeResult[];
  readonly costUsd: number;
};

export type SuiteRun = {
  readonly suite: Suite;
  readonly cases: readonly SuiteCase[];
  readonly prepared: PreparedTarget;
  readonly trials: number;
  readonly maxConcurrency: number;
  readonly budgetUsd?: number;
  readonly prices: PriceTable;
  // Judges and the simulated user ask models through this.
  readonly modelRunner: (provider: Provider) => ModelRunner;
  // By Failure Mode id, for the judged ones.
  readonly judges?: ReadonlyMap<string, PreparedJudge>;
  // Verdicts of earlier judge calls; a repeat of the same question is answered from here.
  readonly judgeCache?: ScoreStore;
};

export type PreparedJudge = {
  readonly examples: readonly Example[];
  readonly trainCases: ReadonlySet<string>;
  readonly standing: Standing;
};

// Bump when what is sent to a judge changes in a way promptHash cannot see.
const JUDGE_CACHE_VERSION = 1;

const costOf = (calls: readonly Usage[]) => calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0);

export async function runSuite(run: SuiteRun): Promise<SuiteResult> {
  const { suite, cases, trials, budgetUsd } = run;
  const planned = Array.from({ length: trials }, (_, index) => cases.map((evalCase) => ({ evalCase, trial: index + 1 }))).flat();
  const done: TrialResult[] = [];
  let spent = 0;
  let next = 0;
  const startedAt = new Date().toISOString();
  const worker = async () => {
    while (next < planned.length && !(budgetUsd !== undefined && spent >= budgetUsd)) {
      const index = next++;
      const result = await runTrial(run, planned[index]!.evalCase, planned[index]!.trial);
      spent += costOf(result.usage);
      done[index] = result;
    }
  };
  await Promise.all(Array.from({ length: Math.min(run.maxConcurrency, planned.length) }, worker));

  const ran = done.filter(Boolean);
  const judgements = ran.flatMap((trial) => trial.judgements.map((each) => ({ ...each, caseId: trial.caseId })));
  const { label, model } = suite.target;
  return {
    suiteId: suite.id,
    startedAt,
    ...(suite.dataset === undefined ? {} : { dataset: suite.dataset }),
    target: { label, ...(model === undefined ? {} : { model }), ...(run.prepared.prompt === undefined ? {} : { prompt: run.prepared.prompt }) },
    cases: cases.length,
    trialsPerCase: trials,
    trials: ran,
    skippedForBudget: planned.length - ran.length,
    modes: suite.assessors.map(({ failureMode, kind }) =>
      modeResult(failureMode, kind, judgements, run.judges?.get(failureMode)?.standing.correction)),
    costUsd: spent,
  };
}

async function runTrial(run: SuiteRun, evalCase: SuiteCase, trial: number): Promise<TrialResult> {
  const { suite, prepared, prices } = run;
  const { subject, startingFiles } = prepared;
  const startedAt = performance.now();
  const every = (reason: string): Judgement[] =>
    suite.assessors.map(({ name, failureMode }) => ({ assessor: name, failureMode, outcome: 'error', reason }));
  const failed = (error: string): TrialResult => ({
    caseId: evalCase.id, input: evalCase.input.userMessage, trial, latencyMs: performance.now() - startedAt, error, judgements: every(error), usage: [],
  });

  const answered = await answerCase(run, evalCase).catch((error: unknown) => failure({ detail: String(error) }));
  if (!answered.ok) return failed(answered.error.detail);

  const { response: reply, simulatorUsage, conversation } = answered.value;
  const { output, trajectory, contexts, files, skillLoaded, usage, latencyMs } = reply;
  const record: EvalRecord = {
    output: { text: output },
    startingFiles,
    ...(trajectory ? { trajectory } : {}),
    ...(contexts ? { contexts } : {}),
    ...(files ? { files } : {}),
    ...(skillLoaded === undefined ? {} : { skillLoaded }),
    ...(conversation ? { conversation } : {}),
  };
  const assessed = await Promise.all(suite.assessors.map((assessor) => assess(run, assessor, record, evalCase)));
  const subjectCall = usage ? priced(usage, prices) : undefined;
  return {
    caseId: evalCase.id,
    input: evalCase.input.userMessage,
    trial,
    ...(trajectory ? { trajectory } : {}),
    ...(subjectCall?.costUsd === undefined ? {} : { costUsd: subjectCall.costUsd }),
    latencyMs: latencyMs ?? performance.now() - startedAt,
    judgements: assessed.map((each) => each.judgement),
    output,
    ...(contexts ? { contexts } : {}),
    ...(files ? { files } : {}),
    ...(skillLoaded === undefined ? {} : { skillLoaded }),
    ...(conversation ? { conversation } : {}),
    usage: [...(usage ? [usage] : []), ...simulatorUsage, ...assessed.flatMap((each) => each.usage)].map((call) => priced(call, prices)),
  };
}

type Answered = {
  readonly response: SubjectResponse;
  readonly simulatorUsage: readonly Usage[];
  readonly conversation?: EvalRecord['conversation'];
};

async function answerCase(run: SuiteRun, evalCase: SuiteCase): Promise<Result<Answered, SubjectFailure>> {
  const { suite, prepared, modelRunner } = run;
  const { subject, startingFiles } = prepared;
  const { userMessage, earlierTurns, simulatedUser: spec } = evalCase.input;
  const metadata = { files: startingFiles };
  if (!spec) {
    if (earlierTurns && !subject.supportsTurns) return failure({ detail: 'this case has several turns, which the target cannot hold' });
    const response = await subject.respond(userMessage, earlierTurns, metadata);
    return response.ok ? success({ response: response.value, simulatorUsage: [] }) : response;
  }
  if (!subject.converse) return failure({ detail: 'this case needs a simulated user, which the target cannot talk to' });
  if (!suite.simulator) return failure({ detail: 'this case needs a simulated user, and the suite names no simulator' });
  const opened = await subject.converse(metadata);
  if (!opened.ok) return opened;
  const user = simulatedUser({ runner: modelRunner(suite.simulator.provider), model: suite.simulator.model }, spec);
  const talked = await talk({ conversation: opened.value, user, firstMessage: userMessage, maxTurns: spec.maxTurns ?? DEFAULT_MAX_TURNS });
  if (!talked.ok) return talked;
  const { response, simulatorUsage, turns, endedBy } = talked.value;
  return success({ response, simulatorUsage, conversation: { turns, endedBy } });
}

// What assessing one record needs; a run has all of it, production monitoring has a suite's modes and assessors.
export type Assessing = Pick<SuiteRun, 'modelRunner' | 'judges' | 'judgeCache'> & { readonly suite: Pick<Suite, 'failureModes'> };

export async function assess(
  { suite, modelRunner, judges, judgeCache }: Assessing,
  assessor: Assessor,
  record: EvalRecord,
  evalCase: SuiteCase,
): Promise<{ judgement: Judgement; usage: readonly Usage[] }> {
  const { name, failureMode } = assessor;
  const judged = (outcome: Judgement['outcome'], reason: string, usage: readonly Usage[] = []) => ({
    judgement: { assessor: name, failureMode, outcome, reason },
    usage,
  });
  try {
    if (assessor.kind === 'code') {
      const verdict = await assessor.score({ record, case: evalCase });
      if (!verdict) return judged('not_applicable', 'nothing to check');
      return judged(verdict.passed ? 'pass' : 'fail', verdict.reason);
    }
    if (assessor.appliesTo && !assessor.appliesTo(evalCase)) return judged('not_applicable', 'not for this case');
    const prepared = judges?.get(failureMode);
    if (prepared?.trainCases.has(evalCase.id)) return judged('not_applicable', 'the judge learns from this case');
    const mode = suite.failureModes.find((each) => each.id === failureMode)!;
    const backend = { runner: modelRunner(assessor.provider), model: assessor.model };
    const seen = shown(record, evalCase);
    const examples = prepared?.examples ?? [];
    const key = createHash('sha256')
      .update(JSON.stringify([JUDGE_CACHE_VERSION, assessor.provider, assessor.model, promptHash(mode, examples), seen]))
      .digest('hex');
    const remembered = await judgeCache?.get(key);
    if (remembered?.kind === 'scored') return judged(remembered.passed ? 'pass' : 'fail', remembered.reason);
    const score = await judge(backend, mode, seen, examples);
    if (score.kind === 'scored') {
      const { modelCalls, ...free } = score;
      await judgeCache?.set(key, free);
    }
    if (score.kind !== 'scored') return judged('error', score.reason, score.modelCalls);
    return judged(score.passed ? 'pass' : 'fail', score.reason, score.modelCalls);
  } catch (error) {
    return judged('error', (error as Error).message);
  }
}
