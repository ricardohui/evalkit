import type { Trajectory } from '../../subjects/trajectory.ts';
import type { FailureMode, SuiteCase } from '../define.ts';
import { stableOrder } from '../validation/splits.ts';
import type { ReviewItem, Step } from './protocol.ts';
import { recordIdOf, type SavedResult, type SavedTrial } from './results.ts';

export type QueueRequest = {
  readonly queueId: string;
  readonly task: 'open_coding' | 'gold';
  readonly cases: readonly SuiteCase[];
  readonly results: readonly SavedResult[];
  // Gold queues judge one Failure Mode, over the cases its judge applies to.
  readonly mode?: FailureMode;
  readonly appliesTo?: (evalCase: SuiteCase) => boolean;
  // The SKILL.md under test, so a reviewer can see what was asked of the agent.
  readonly skill?: string;
  readonly select: 'failures' | 'all';
};

// Checks miss failures, so some passing traces are always reviewed too.
const RANDOM_SHARE = 0.2;

const failed = ({ judgements = [] }: SavedTrial) => judgements.some(({ outcome }) => outcome === 'fail' || outcome === 'error');

// The temporary folder a coding agent worked in means nothing to a reader.
const WORKING_FOLDER = /(?:\/[\w.-]+)*\/evalkit-work-\w+\//g;

const shortened = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value).replace(WORKING_FOLDER, ''));

function stepsOf(userMessages: readonly string[], trajectory: Trajectory | undefined): Step[] {
  const asked: Step[] = userMessages.map((content) => ({ kind: 'message', role: 'user', content }));
  const done = (trajectory?.steps ?? []).flatMap((step, index): Step[] => {
    if (step.type === 'user') return [{ kind: 'message', role: 'user', content: step.content }];
    if (step.type !== 'tool_call') {
      return step.type === 'response' ? [{ kind: 'message', role: 'assistant', content: step.content }] : [];
    }
    if (step.tool === 'Skill') {
      const name = String(step.arguments['skill']);
      return [{ kind: 'skill_loaded', name: name.slice(name.indexOf(':') + 1) }];
    }
    const id = `t${index}`;
    return [
      { kind: 'tool_call', name: step.tool, input: step.arguments, id },
      ...(step.result === undefined
        ? []
        : [{ kind: 'tool_result' as const, name: step.tool, output: step.result, isError: step.error !== undefined, id }]),
    ];
  });
  return [...asked, ...done];
}

export function reviewQueue({ queueId, task, cases, results, mode, appliesTo, skill, select }: QueueRequest): { items: ReviewItem[]; leftOut: number } {
  const answered = results.flatMap((result) => result.trials.flatMap((trial) => {
    const evalCase = cases.find((each) => each.id === trial.caseId);
    if (trial.output === undefined || !evalCase || (appliesTo && !appliesTo(evalCase))) return [];
    return [{ result, trial: trial as SavedTrial & { output: string }, evalCase }];
  }));
  const order = (recordId: string) => stableOrder(`${queueId}/${recordId}`);
  const shuffled = answered
    .map(({ result, trial, evalCase }) => ({ result, trial, evalCase, recordId: recordIdOf(result, trial) }))
    .sort((a, b) => order(a.recordId).localeCompare(order(b.recordId)));
  const failures = shuffled.filter(({ trial }) => failed(trial));
  const others = shuffled.filter(({ trial }) => !failed(trial));
  const wanted = Math.max(1, Math.round((failures.length * RANDOM_SHARE) / (1 - RANDOM_SHARE)));
  const sampled = new Set(select === 'all' ? others : others.slice(0, wanted));
  const items = shuffled
    .filter((each) => failed(each.trial) || sampled.has(each))
    .map(({ result, trial, evalCase, recordId }, index): ReviewItem => {
      const { input, reference } = evalCase;
      const { files, contexts, trajectory, output, caseId, costUsd, latencyMs = 0, conversation } = trial;
      const harness = result.target?.label ?? 'unknown';
      return {
        schema: 'evalkit.review-item/v1',
        itemId: `${queueId}/${index + 1}`,
        queueId,
        task,
        record: {
          recordId,
          caseId,
          output,
          steps: shortened(stepsOf(conversation ? [] : [...(input.earlierTurns ?? []), input.userMessage], trajectory)),
          artifacts: { ...(files ? { files } : {}), ...(contexts ? { contexts } : {}), ...(skill === undefined ? {} : { skill }) },
          meta: {
            model: result.target?.model ?? 'unknown',
            harness,
            target: harness,
            versions: {},
            trial: trial.trial,
            ...(costUsd === undefined ? {} : { costUsd }),
            latencyMs,
            turns: conversation?.turns ?? trajectory?.iterations ?? 0,
            hitTurnCap: conversation?.endedBy === 'turn_limit',
          },
        },
        case: {
          id: evalCase.id,
          input: { userMessage: input.userMessage, ...(input.earlierTurns ? { earlierTurns: [...input.earlierTurns] } : {}) },
          ...(reference === undefined ? {} : { reference }),
        },
        failureModes: mode
          ? [{ id: mode.id, title: mode.title, ...(mode.fail ? { fail: mode.fail } : {}), ...(mode.pass ? { pass: mode.pass } : {}) }]
          : [],
        prefill: [],
        reason: select === 'failures' && failed(trial) ? 'failure' : 'random',
        blind: true,
      };
    });
  return { items, leftOut: shuffled.length - items.length };
}
