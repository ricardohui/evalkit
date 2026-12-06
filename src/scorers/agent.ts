import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { toolCallsOf, type ToolCall, type Trajectory } from '../subjects/trajectory.ts';
import { askJudge, type JudgeBackend } from './ask-judge.ts';
import { scorer, type Judged, type Score, type Scorer } from './base.ts';

const TOOL_PASS_SHARE = 0.8;
const EFFICIENCY_PASS = 0.5;
const COHERENCE_PASS = 0.7;
const COMPLETION_PASS = 0.75;
const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_MAX_TOOL_CALLS = 5;
const WEIGHTS = { iterations: 0.3, toolCalls: 0.5, errors: 0.2 };
const PENALTY_PER_FAULT = 0.2;
const LARGEST_PENALTY = 0.6;
const RESULT_PREVIEW = 200;
const COMPLETION_TRAJECTORY_PREVIEW = 2000;

const NO_TRAJECTORY: Score = { kind: 'not-applicable', reason: 'the subject returned no trajectory' };

const expectedToolsSchema = z.array(z.string()).optional();
const expectedArgsSchema = z.array(z.record(z.string(), z.unknown()).nullable()).optional();

function expectedTools(metadata: Judged['metadata']): { ok: true; tools: string[] | undefined } | { ok: false } {
  const parsed = expectedToolsSchema.safeParse(metadata['expected_tools']);
  return parsed.success ? { ok: true, tools: parsed.data } : { ok: false };
}

const BAD_EXPECTED_TOOLS: Score = { kind: 'error', reason: 'metadata.expected_tools must be a list of tool names' };

export function toolCorrectness({ strictOrder = false } = {}): Scorer {
  return scorer(
    strictOrder ? 'tool_order' : 'tool_correctness',
    ({ metadata, trajectory }) => {
      if (!trajectory) return NO_TRAJECTORY;
      const expected = expectedTools(metadata);
      if (!expected.ok) return BAD_EXPECTED_TOOLS;
      if (!expected.tools) return { kind: 'not-applicable', reason: 'no metadata.expected_tools' };
      const args = expectedArgsSchema.safeParse(metadata['expected_args']);
      if (!args.success) return { kind: 'error', reason: 'metadata.expected_args must be a list of objects' };
      return compareCalls(expected.tools, args.data ?? [], toolCallsOf(trajectory), strictOrder);
    },
    { strictOrder },
  );
}

function compareCalls(
  expected: readonly string[],
  expectedArgs: readonly (Record<string, unknown> | null)[],
  calls: readonly ToolCall[],
  strictOrder: boolean,
): Score {
  const actual = calls.map((call) => call.tool);
  const missing = without(expected, actual);
  const extra = without(actual, expected);
  if (expected.length === 0) {
    const passed = calls.length === 0;
    return { kind: 'scored', value: passed ? 1 : 0, passed, reason: passed ? 'no tool called, as expected' : `extra: ${extra.join(', ')}` };
  }
  const wrong = wrongArguments(expected, expectedArgs, calls);
  const matched = strictOrder ? longestCommonSubsequence(expected, actual) : expected.length - missing.length;
  const value = Math.max(0, matched - wrong.length) / expected.length;
  const reason = [
    ...(missing.length ? [`missing: ${missing.join(', ')}`] : []),
    ...(extra.length ? [`extra: ${extra.join(', ')}`] : []),
    ...(wrong.length ? [`wrong arguments: ${wrong.join(', ')}`] : []),
    ...(strictOrder && matched < expected.length - missing.length ? ['out of order'] : []),
  ].join('; ');
  return { kind: 'scored', value, passed: value >= TOOL_PASS_SHARE && wrong.length === 0, reason: reason || 'expected tools called' };
}

function without(from: readonly string[], remove: readonly string[]): string[] {
  const left = [...remove];
  return from.filter((item) => {
    const index = left.indexOf(item);
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

function wrongArguments(
  expected: readonly string[],
  expectedArgs: readonly (Record<string, unknown> | null)[],
  calls: readonly ToolCall[],
): string[] {
  const unused = [...calls];
  return expected.flatMap((tool, index) => {
    const wanted = expectedArgs[index];
    const candidates = unused.filter((call) => call.tool === tool);
    if (candidates.length === 0) return [];
    const matching = candidates.find((call) =>
      Object.entries(wanted ?? {}).every(([key, value]) => isDeepStrictEqual(call.arguments[key], value)));
    unused.splice(unused.indexOf(matching ?? candidates[0]!), 1);
    return matching ? [] : [tool];
  });
}

function longestCommonSubsequence(first: readonly string[], second: readonly string[]): number {
  let previous = new Array<number>(second.length + 1).fill(0);
  for (const item of first) {
    const current = [0];
    for (const [index, other] of second.entries()) {
      current.push(item === other ? previous[index]! + 1 : Math.max(previous[index + 1]!, current[index]!));
    }
    previous = current;
  }
  return previous[second.length]!;
}

export function trajectoryEfficiency({ maxIterations = DEFAULT_MAX_ITERATIONS, maxToolCalls = DEFAULT_MAX_TOOL_CALLS } = {}): Scorer {
  return scorer(
    'trajectory_efficiency',
    ({ metadata, trajectory }) => {
      if (!trajectory) return NO_TRAJECTORY;
      const expected = expectedTools(metadata);
      if (!expected.ok) return BAD_EXPECTED_TOOLS;
      const limit = typeof metadata['max_iterations'] === 'number' ? metadata['max_iterations'] : maxIterations;
      return efficiencyOf(trajectory, expected.tools?.length, limit, maxToolCalls);
    },
    { maxIterations, maxToolCalls },
  );
}

function efficiencyOf(trajectory: Trajectory, optimalCalls: number | undefined, maxIterations: number, maxToolCalls: number): Score {
  const calls = toolCallsOf(trajectory);
  const { iterations } = trajectory;
  const optimalIterations = (optimalCalls ?? calls.length) + 1;
  const iterationScore =
    iterations <= optimalIterations
      ? 1
      : Math.max(0, (maxIterations - iterations) / Math.max(1, maxIterations - optimalIterations));
  const callTarget = optimalCalls ?? maxToolCalls;
  const callScore = calls.length <= callTarget ? 1 : callTarget / calls.length;
  const redundant = calls.filter((call, index) =>
    calls.slice(0, index).some((earlier) =>
      earlier.tool === call.tool && !earlier.error && isDeepStrictEqual(earlier.arguments, call.arguments))).length;
  const agentErrors = calls.filter((call) => call.error?.origin === 'agent').length;
  const penalty = Math.min((redundant + agentErrors) * PENALTY_PER_FAULT, LARGEST_PENALTY);
  const value = Math.min(1, WEIGHTS.iterations * iterationScore + WEIGHTS.toolCalls * callScore + WEIGHTS.errors * (1 - penalty));
  const withinLimits = iterations <= maxIterations && calls.length <= Math.max(maxToolCalls, optimalCalls ?? 0);
  return {
    kind: 'scored',
    value,
    passed: withinLimits && value >= EFFICIENCY_PASS,
    reason: `${iterations} iterations, ${calls.length} tool calls, ${redundant} redundant, ${agentErrors} agent errors${withinLimits ? '' : '; over limit'}`,
  };
}

const trajectoryText = (trajectory: Trajectory): string =>
  trajectory.steps
    .map((step) =>
      step.type === 'tool_call'
        ? `tool ${step.tool}(${JSON.stringify(step.arguments)}) -> ${step.error ? `error: ${step.error.message}` : (step.result ?? '').slice(0, RESULT_PREVIEW)}`
        : `${step.type}: ${step.content}`)
    .join('\n');

const coherenceSchema = z.object({
  coherence_score: z.number().min(0).max(1),
  issues: z.array(z.object({ type: z.string(), description: z.string() })),
  reasoning: z.string(),
});

export function multiTurnCoherence(backend: JudgeBackend): Scorer {
  return scorer(
    'coherence',
    ({ input, output, trajectory }) => {
      if (!trajectory) return NO_TRAJECTORY;
      return askJudge(backend, {
        instructions: [
          'Judge whether the agent run is coherent. Look for contradictions, repetition, lost context, goal drift and illogical flow.',
          'Reply with JSON only: {"coherence_score":<0-1>,"issues":[{"type":"<kind>","description":"<what>"}],"reasoning":"<why>"}',
        ],
        data: { task: input, trajectory: trajectoryText(trajectory), answer: output },
        replyShape: coherenceSchema,
        toScore: ({ coherence_score, issues, reasoning }) => ({
          kind: 'scored',
          value: coherence_score,
          passed: coherence_score >= COHERENCE_PASS,
          reason: [reasoning, ...issues.map((issue) => `${issue.type}: ${issue.description}`)].join('; '),
        }),
      });
    },
    { model: backend.model, rubric: 'coherence' },
  );
}

const completionSchema = z.object({
  score: z.union([z.literal(0), z.literal(0.25), z.literal(0.5), z.literal(0.75), z.literal(1)]),
  reasoning: z.string(),
});

export function taskCompletion(backend: JudgeBackend): Scorer {
  return scorer(
    'task_completion',
    ({ input, output, trajectory }) => {
      if (!trajectory) return NO_TRAJECTORY;
      return askJudge(backend, {
        instructions: [
          'Judge whether the agent completed the task: 1 fully, 0.75 mostly, 0.5 partly, 0.25 barely, 0 not at all.',
          'Reply with JSON only: {"score":<1|0.75|0.5|0.25|0>,"reasoning":"<why>"}',
        ],
        data: { task: input, trajectory: trajectoryText(trajectory).slice(0, COMPLETION_TRAJECTORY_PREVIEW), answer: output },
        replyShape: completionSchema,
        toScore: ({ score, reasoning }) => ({ kind: 'scored', value: score, passed: score >= COMPLETION_PASS, reason: reasoning }),
      });
    },
    { model: backend.model, rubric: 'task-completion' },
  );
}
