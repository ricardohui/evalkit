// Plays a simulated user against any agent that can hold a conversation.
import { failure, success, type Result } from '../result.ts';
import type { Conversation, SubjectFailure, SubjectResponse } from '../subjects/subject.ts';
import type { Trajectory } from '../subjects/trajectory.ts';
import type { Usage } from '../types.ts';
import type { Exchange, SimulatedUser } from './simulated-user.ts';

export type Talk = {
  readonly conversation: Conversation;
  readonly user: SimulatedUser;
  readonly firstMessage: string;
  readonly maxTurns: number;
};

export type Talked = {
  // The agent's last reply, with every turn's steps in order and the agent's cost added up.
  readonly response: SubjectResponse;
  readonly simulatorUsage: readonly Usage[];
  readonly turns: number;
  readonly endedBy: 'goal_met' | 'turn_limit';
};

export async function talk(request: Talk): Promise<Result<Talked, SubjectFailure>> {
  try {
    return await converse(request);
  } finally {
    await request.conversation.end();
  }
}

async function converse({ conversation, user, firstMessage, maxTurns }: Talk): Promise<Result<Talked, SubjectFailure>> {
  const history: Exchange[] = [];
  const spoken: string[] = [];
  const replies: SubjectResponse[] = [];
  const simulatorUsage: Usage[] = [];
  let message = firstMessage;
  for (let turn = 1; ; turn++) {
    const reply = await conversation.say(message);
    if (!reply.ok) return failure({ detail: `turn ${turn}: ${reply.error.detail}` });
    spoken.push(message);
    replies.push(reply.value);
    history.push({ speaker: 'user', text: message }, { speaker: 'agent', text: reply.value.output });

    const next = await user.next(history);
    if (!next.ok) return next;
    simulatorUsage.push(next.value.usage);
    const { move } = next.value;
    if (move.kind === 'done') return withEvidence(conversation, spoken, replies, simulatorUsage, 'goal_met');
    if (turn >= maxTurns) return withEvidence(conversation, spoken, replies, simulatorUsage, 'turn_limit');
    message = move.message;
  }
}

async function withEvidence(
  conversation: Conversation,
  spoken: readonly string[],
  replies: readonly SubjectResponse[],
  simulatorUsage: readonly Usage[],
  endedBy: Talked['endedBy'],
): Promise<Result<Talked, SubjectFailure>> {
  let traced = replies;
  if (conversation.turnEvidence) {
    const evidence = await conversation.turnEvidence();
    if (!evidence.ok) return evidence;
    if (evidence.value.length !== replies.length) {
      return failure({ detail: `the traces cover ${evidence.value.length} turns, but ${replies.length} were spoken` });
    }
    traced = replies.map((reply, index) => ({ ...reply, ...evidence.value[index]! }));
  }
  const steps = traced.flatMap((reply, index): Trajectory['steps'] => [{ type: 'user', content: spoken[index]! }, ...stepsOf(reply)]);
  return success(outcome(traced, steps, simulatorUsage, replies.length, endedBy));
}

const stepsOf = ({ output, trajectory }: SubjectResponse): Trajectory['steps'] =>
  trajectory?.steps.some((step) => step.type === 'response')
    ? trajectory.steps
    : [...(trajectory?.steps ?? []), { type: 'response', content: output }];

function outcome(
  replies: readonly SubjectResponse[],
  steps: Trajectory['steps'],
  simulatorUsage: readonly Usage[],
  turns: number,
  endedBy: Talked['endedBy'],
): Talked {
  const last = replies.at(-1)!;
  const used = replies.flatMap(({ usage }) => (usage ? [usage] : []));
  const latencies = replies.map(({ latencyMs }) => latencyMs);
  const contexts = replies.flatMap(({ contexts }) => contexts ?? []);
  const iterations = replies.reduce((total, { trajectory }) => total + (trajectory?.iterations ?? 0), 0);
  const skillKnown = replies.some(({ skillLoaded }) => skillLoaded !== undefined);
  return {
    response: {
      output: last.output,
      trajectory: { iterations, steps: [...steps] },
      ...(used.length === 0 ? {} : { usage: sum(used) }),
      ...(contexts.length === 0 ? {} : { contexts }),
      ...(latencies.every((each) => each !== undefined) ? { latencyMs: latencies.reduce<number>((a, b) => a + b!, 0) } : {}),
      ...(last.files ? { files: last.files } : {}),
      ...(skillKnown ? { skillLoaded: replies.some(({ skillLoaded }) => skillLoaded) } : {}),
    },
    simulatorUsage,
    turns,
    endedBy,
  };
}

function sum(usages: readonly Usage[]): Usage {
  const costs = usages.flatMap(({ costUsd }) => (costUsd === undefined ? [] : [costUsd]));
  return {
    ...(usages[0]!.model === undefined ? {} : { model: usages[0]!.model }),
    inputTokens: usages.reduce((total, { inputTokens }) => total + inputTokens, 0),
    outputTokens: usages.reduce((total, { outputTokens }) => total + outputTokens, 0),
    ...(costs.length === 0 ? {} : { costUsd: costs.reduce((a, b) => a + b, 0) }),
  };
}
