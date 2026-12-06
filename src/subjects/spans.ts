// The span contract of REQ-172: OpenTelemetry GenAI names, as an agent on AgentCore Runtime records them.
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { Usage } from '../types.ts';
import type { ToolCall, Trajectory } from './trajectory.ts';

const jsonText = <Parsed extends z.ZodType>(schema: Parsed) =>
  z.string().transform((text, context) => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      context.addIssue('is not JSON');
      return z.NEVER;
    }
  }).pipe(schema);

export const spanSchema = z.object({
  spanId: z.string(),
  startTimeUnixNano: z.number(),
  durationNano: z.number(),
  status: z.object({ code: z.string().optional(), message: z.string().optional() }).optional(),
  attributes: z.looseObject({
    'session.id': z.string().optional(),
    'gen_ai.operation.name': z.string().optional(),
    'gen_ai.request.model': z.string().optional(),
    'gen_ai.usage.input_tokens': z.number().optional(),
    'gen_ai.usage.output_tokens': z.number().optional(),
    'gen_ai.tool.name': z.string().optional(),
    'gen_ai.tool.call.arguments': jsonText(z.record(z.string(), z.unknown())).optional(),
    'gen_ai.tool.call.result': z.string().optional(),
    'gen_ai.retrieval.documents': jsonText(z.array(z.string())).optional(),
    'error.type': z.string().optional(),
  }),
});

export type Span = z.infer<typeof spanSchema>;

export type Evidence = {
  readonly trajectory: Trajectory;
  readonly contexts?: string[];
  readonly usage?: Usage;
};

const NANOS_PER_MILLISECOND = 1_000_000;

export const turnsTracedIn = (spans: readonly Span[]): number =>
  spans.filter((span) => span.attributes['gen_ai.operation.name'] === 'invoke_agent').length;

export function evidenceFrom(spans: readonly Span[]): Result<Evidence, string> {
  const ordered = [...spans].sort((a, b) => a.startTimeUnixNano - b.startTimeUnixNano);
  const modelCalls = ordered.filter((span) => span.attributes['gen_ai.operation.name'] === 'chat');
  const toolSpans = ordered.filter((span) => span.attributes['gen_ai.operation.name'] === 'execute_tool');
  const unnamed = toolSpans.find((span) => !span.attributes['gen_ai.tool.name']);
  if (unnamed) return failure(`the tool span ${unnamed.spanId} has no gen_ai.tool.name`);

  const contexts = ordered.flatMap((span) => span.attributes['gen_ai.retrieval.documents'] ?? []);
  const usage = usageOf(modelCalls);
  return success({
    trajectory: { iterations: modelCalls.length, steps: toolSpans.map(toolCallFrom) },
    ...(contexts.length > 0 ? { contexts } : {}),
    ...(usage ? { usage } : {}),
  });
}

const operationOf = (span: Span) => span.attributes['gen_ai.operation.name'];

// One Evidence per turn: whatever ran inside an invoke_agent span belongs to that turn.
export function evidenceByTurn(spans: readonly Span[]): Result<Evidence[], string> {
  const turns = spans.filter((span) => operationOf(span) === 'invoke_agent').sort((a, b) => a.startTimeUnixNano - b.startTimeUnixNano);
  const inside = (turn: Span, span: Span) =>
    span.startTimeUnixNano >= turn.startTimeUnixNano && span.startTimeUnixNano <= turn.startTimeUnixNano + turn.durationNano;
  const others = spans.filter((span) => operationOf(span) !== 'invoke_agent');
  const stray = others.find((span) => !turns.some((turn) => inside(turn, span)));
  if (stray) return failure(`the span ${stray.spanId} belongs to no turn`);

  const evidence: Evidence[] = [];
  for (const turn of turns) {
    const found = evidenceFrom(others.filter((span) => inside(turn, span)));
    if (!found.ok) return found;
    evidence.push(found.value);
  }
  return success(evidence);
}

function toolCallFrom({ attributes, status, durationNano }: Span): ToolCall {
  const result = attributes['gen_ai.tool.call.result'];
  const origin = attributes['error.type'] === 'infrastructure' ? 'infrastructure' : 'agent';
  return {
    type: 'tool_call',
    tool: attributes['gen_ai.tool.name']!,
    arguments: attributes['gen_ai.tool.call.arguments'] ?? {},
    latencyMs: durationNano / NANOS_PER_MILLISECOND,
    ...(result === undefined ? {} : { result }),
    ...(status?.code === 'ERROR' ? { error: { message: status.message ?? 'the tool failed', origin } } : {}),
  };
}

function usageOf(modelCalls: readonly Span[]): Usage | undefined {
  if (modelCalls.length === 0) return undefined;
  const total = (key: 'gen_ai.usage.input_tokens' | 'gen_ai.usage.output_tokens') =>
    modelCalls.reduce((sum, span) => sum + (span.attributes[key] ?? 0), 0);
  const model = modelCalls[0]!.attributes['gen_ai.request.model'];
  return {
    ...(model ? { model } : {}),
    inputTokens: total('gen_ai.usage.input_tokens'),
    outputTokens: total('gen_ai.usage.output_tokens'),
  };
}
