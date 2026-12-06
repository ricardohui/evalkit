import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from '@aws-sdk/client-bedrock-agentcore';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import { cloudWatchSpans, traceSettingsSchema } from './cloudwatch-spans.ts';
import { evidenceByTurn, evidenceFrom } from './spans.ts';
import type { Conversation, Subject, SubjectFailure, SubjectResponse } from './subject.ts';
import { trajectorySchema } from './trajectory.ts';

const INPUT_PLACEHOLDER = '{{input}}';
const RUNTIME_ARN = /^arn:aws[\w-]*:bedrock-agentcore:([a-z0-9-]+):\d{12}:runtime\/[\w-]+$/;

const settingsSchema = z.strictObject({
  arn: z.string().regex(RUNTIME_ARN, 'must be an AgentCore runtime ARN'),
  qualifier: z.string().optional(),
  endpoint: z.url().optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  outputPath: z.string().min(1).optional(),
  traces: traceSettingsSchema.optional(),
});

export type AgentCoreSettings = z.input<typeof settingsSchema>;

const usageSchema = z.object({
  model: z.string().optional(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.number().optional(),
});

export async function agentCoreSubjectFrom(
  specification: string,
  options: { timeoutMs: number },
): Promise<Result<Subject, string>> {
  let document: unknown = { arn: specification };
  if (!specification.startsWith('arn:')) {
    try {
      document = JSON.parse(await readFile(specification, 'utf8'));
    } catch (error) {
      return failure(`cannot read AgentCore settings ${specification}: ${(error as Error).message}`);
    }
  }
  const settings = settingsSchema.safeParse(document);
  return settings.success
    ? success(agentCoreSubject(settings.data, options))
    : failure(`AgentCore settings: ${z.prettifyError(settings.error)}`);
}

export function agentCoreSubject(settings: AgentCoreSettings, { timeoutMs }: { timeoutMs: number }): Subject {
  const { arn, qualifier, endpoint, payload = { prompt: INPUT_PLACEHOLDER }, outputPath = 'output', traces } = settings;
  const region = RUNTIME_ARN.exec(arn)![1]!;
  // A single attempt: repeating a failed invocation could repeat the agent's actions.
  const client = new BedrockAgentCoreClient({ region, maxAttempts: 1, ...(endpoint ? { endpoint } : {}) });
  const spansOf = traces ? cloudWatchSpans(traceSettingsSchema.parse(traces), region) : undefined;

  async function invoke(input: string, sessionId: string): Promise<Result<SubjectResponse, SubjectFailure>> {
    const abortSignal = AbortSignal.timeout(timeoutMs);
    let text: string;
    let contentType: string;
    try {
      const reply = await client.send(
        new InvokeAgentRuntimeCommand({
          agentRuntimeArn: arn,
          runtimeSessionId: sessionId,
          contentType: 'application/json',
          accept: 'application/json',
          payload: new TextEncoder().encode(JSON.stringify(fill(payload, input))),
          ...(qualifier ? { qualifier } : {}),
        }),
        { abortSignal },
      );
      contentType = reply.contentType ?? '';
      text = (await reply.response?.transformToString()) ?? '';
    } catch (error) {
      if (abortSignal.aborted) return failure({ detail: `no reply within ${timeoutMs} ms` });
      const { name, message } = error as Error;
      return failure({ detail: `AgentCore invocation failed: ${name}: ${message}` });
    }
    // With traces as the evidence, only the answer is taken from the reply.
    return readReply(text, contentType, outputPath, spansOf ? 'output only' : 'everything');
  }

  return {
    supportsTurns: true,
    async converse() {
      const sessionId = randomUUID();
      const startedAt = Date.now();
      let turns = 0;
      const conversation: Conversation = {
        async say(message) {
          turns += 1;
          return invoke(message, sessionId);
        },
        async end() {},
      };
      if (!spansOf) return success(conversation);
      return success({
        ...conversation,
        async turnEvidence() {
          const spans = await spansOf({ id: sessionId, startedAt, turns });
          if (!spans.ok) return failure({ detail: spans.error });
          const evidence = evidenceByTurn(spans.value);
          return evidence.ok ? evidence : failure({ detail: evidence.error });
        },
      });
    },
    async respond(input, earlierTurns = []) {
      const sessionId = randomUUID();
      const startedAt = Date.now();
      const replies: SubjectResponse[] = [];
      for (const turn of [...earlierTurns, input]) {
        const reply = await invoke(turn, sessionId);
        if (!reply.ok) return reply;
        replies.push(reply.value);
      }
      if (!spansOf) return success(wholeConversation(replies));

      const latencyMs = Date.now() - startedAt;
      const spans = await spansOf({ id: sessionId, startedAt, turns: replies.length });
      if (!spans.ok) return failure({ detail: spans.error });
      const evidence = evidenceFrom(spans.value);
      if (!evidence.ok) return failure({ detail: evidence.error });
      return success({ output: replies.at(-1)!.output, latencyMs, ...evidence.value });
    },
  };
}

function wholeConversation(replies: readonly SubjectResponse[]): SubjectResponse {
  const last = replies.at(-1)!;
  if (replies.length === 1) return last;
  const trajectories = replies.flatMap((reply) => reply.trajectory ?? []);
  const contexts = replies.flatMap((reply) => reply.contexts ?? []);
  const usages = replies.flatMap((reply) => reply.usage ?? []);
  const availableTools = trajectories.at(-1)?.availableTools;
  return {
    output: last.output,
    ...(trajectories.length > 0
      ? {
          trajectory: {
            steps: trajectories.flatMap((trajectory) => trajectory.steps),
            iterations: trajectories.reduce((sum, trajectory) => sum + trajectory.iterations, 0),
            ...(availableTools ? { availableTools } : {}),
          },
        }
      : {}),
    ...(contexts.length > 0 ? { contexts } : {}),
    ...(usages.length > 0
      ? {
          usage: {
            ...usages.at(-1)!,
            inputTokens: usages.reduce((sum, usage) => sum + usage.inputTokens, 0),
            outputTokens: usages.reduce((sum, usage) => sum + usage.outputTokens, 0),
          },
        }
      : {}),
  };
}

function fill(template: unknown, input: string): unknown {
  if (typeof template === 'string') return template.replaceAll(INPUT_PLACEHOLDER, () => input);
  if (Array.isArray(template)) return template.map((item) => fill(item, input));
  if (typeof template !== 'object' || template === null) return template;
  return Object.fromEntries(Object.entries(template).map(([key, value]) => [key, fill(value, input)]));
}

type Reading = 'everything' | 'output only';

function readReply(
  text: string,
  contentType: string,
  outputPath: string,
  reading: Reading,
): Result<SubjectResponse, SubjectFailure> {
  if (contentType.includes('text/event-stream')) return readStream(text, outputPath, reading);
  if (!contentType.includes('json')) return success({ output: text });
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    return failure({ detail: `the reply is not valid JSON: ${text.slice(0, 100)}` });
  }
  if (typeof document === 'string') return success({ output: document });
  const output = valueAt(document, outputPath);
  if (typeof output !== 'string') {
    return failure({ detail: `no "${outputPath}" in the reply; set outputPath. Got: ${text.slice(0, 100)}` });
  }
  return responseWith(output, document, reading);
}

function readStream(text: string, outputPath: string, reading: Reading): Result<SubjectResponse, SubjectFailure> {
  const chunks: string[] = [];
  let details: Record<string, unknown> = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice('data:'.length).replace(/^ /, '');
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      chunks.push(data);
      continue;
    }
    if (typeof event !== 'object' || event === null) {
      chunks.push(String(event));
      continue;
    }
    const output = valueAt(event, outputPath);
    if (typeof output === 'string') chunks.push(output);
    details = { ...details, ...event };
  }
  if (chunks.length === 0) return failure({ detail: 'the streamed reply carried no text' });
  return responseWith(chunks.join(''), details, reading);
}

const valueAt = (document: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null && Object.hasOwn(value, key)
        ? (value as Record<string, unknown>)[key]
        : undefined,
    document,
  );

function responseWith(output: string, document: unknown, reading: Reading): Result<SubjectResponse, SubjectFailure> {
  if (reading === 'output only') return success({ output });
  const { trajectory, usage, contexts } = (document ?? {}) as { trajectory?: unknown; usage?: unknown; contexts?: unknown };
  const parsedContexts = z.array(z.string()).optional().safeParse(contexts);
  if (!parsedContexts.success) return failure({ detail: 'the agent sent contexts that are not a list of strings' });
  const parsedTrajectory = trajectorySchema.optional().safeParse(trajectory);
  if (!parsedTrajectory.success) {
    return failure({ detail: `the agent sent a malformed trajectory: ${z.prettifyError(parsedTrajectory.error)}` });
  }
  const parsedUsage = usageSchema.safeParse(usage);
  return success({
    output,
    ...(parsedTrajectory.data ? { trajectory: parsedTrajectory.data } : {}),
    ...(parsedContexts.data ? { contexts: parsedContexts.data } : {}),
    ...(parsedUsage.success ? { usage: parsedUsage.data } : {}),
  } as SubjectResponse);
}
