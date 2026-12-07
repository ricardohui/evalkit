// An agent that works in a folder using a Bedrock model's tool use: a Converse loop with the
// confined file tools. The same job as the claude runner, for models that Claude Code cannot run.
import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
  type Message,
  type ToolResultBlock,
} from '@aws-sdk/client-bedrock-runtime';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { failure, success, type Result } from '../result.ts';
import type { ToolCall, Trajectory } from '../subjects/trajectory.ts';
import type { AgentFailure, AgentReply, AgentRequest, AgentRunner } from './agent-runner.ts';
import { readSkill, type Skill } from './skill.ts';
import { workspaceTools, type ToolDefinition, type ToolOutcome } from './workspace-tools.ts';

const MAX_ITERATIONS = 25;
const MAX_OUTPUT_TOKENS = 4096;
const RESULT_PREVIEW = 2000;
const MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 1000;
// ModelErrorException is Bedrock's word for a tool call the model garbled; a fresh sample usually works.
const RETRIED = new Set(['ThrottlingException', 'TooManyRequestsException', 'ServiceUnavailableException', 'ModelErrorException']);

export type Prices = Readonly<Record<string, { readonly inputPerMillion: number; readonly outputPerMillion: number }>>;

export type BedrockAgentOptions = {
  readonly region?: string;
  readonly endpoint?: string;
  readonly timeoutMs: number;
  readonly maxBudgetUsd: number;
  readonly prices: Prices;
  readonly retryDelayMs?: number;
};

type Tokens = { inputTokens: number; outputTokens: number };

const costOf = (prices: Prices, model: string, { inputTokens, outputTokens }: Tokens): number | undefined => {
  const price = prices[model];
  return price === undefined ? undefined : (inputTokens * price.inputPerMillion + outputTokens * price.outputPerMillion) / 1_000_000;
};

// What Claude Code's own system prompt gives its agent; a Bedrock model has no such default.
const BASE_PROMPT = [
  'You are a coding agent working in a project folder. Use your tools to do what you are asked.',
  '- Look at the project with Glob, Grep and Read before you write or change anything. Never guess a file name or what a file contains.',
  '- Use paths relative to the project folder.',
  '- When you are finished, reply with a short answer to what was asked.',
].join('\n');

// Nova's tool use is only dependable with greedy decoding.
const decodingFor = (model: string) =>
  model.includes('amazon.nova')
    ? { inferenceConfig: { maxTokens: MAX_OUTPUT_TOKENS, temperature: 0, topP: 1 }, additionalModelRequestFields: { inferenceConfig: { topK: 1 } } }
    : { inferenceConfig: { maxTokens: MAX_OUTPUT_TOKENS } };

const THINKING = /<thinking>([\s\S]*?)<\/thinking>/g;

function separateThinking(text: string): { thoughts: string[]; answer: string } {
  const thoughts = [...text.matchAll(THINKING)].map((match) => match[1]!.trim()).filter((thought) => thought !== '');
  return { thoughts, answer: text.replace(THINKING, '').trim() };
}

const preview = (text: string) =>
  text.length > RESULT_PREVIEW ? `${text.slice(0, RESULT_PREVIEW)}\n[cut: ${text.length - RESULT_PREVIEW} more characters]` : text;

const skillTool = (skill: Skill): ToolDefinition => ({
  name: 'Skill',
  description: `Load a skill's instructions before you start work it covers. Available skills:\n- ${skill.name}: ${skill.description}`,
  inputSchema: { type: 'object', properties: { skill: { type: 'string', description: 'The skill name' } }, required: ['skill'] },
});

export function bedrockAgent(options: BedrockAgentOptions): AgentRunner {
  const { region, endpoint, timeoutMs, maxBudgetUsd, prices, retryDelayMs = DEFAULT_RETRY_DELAY_MS } = options;
  const histories = new Map<string, Message[]>();
  const client = new BedrockRuntimeClient({
    maxAttempts: 1,
    requestHandler: new NodeHttpHandler(),
    ...(region ? { region } : {}),
    ...(endpoint ? { endpoint } : {}),
  });

  async function sendWithRetries(command: ConverseCommand, signal: AbortSignal) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await client.send(command, { abortSignal: signal });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS || signal.aborted || !RETRIED.has((error as Error).name)) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }

  async function run(request: AgentRequest): Promise<Result<AgentReply, AgentFailure>> {
    if (request.shell) return failure({ detail: 'the bedrock agent has no shell; use the claude harness for one' });
    const files = workspaceTools(request.folder);
    let skill: Skill | undefined;
    if (request.skill !== undefined) {
      const read = await readSkill(request.skill);
      if (!read.ok) return failure({ detail: read.error });
      skill = read.value;
    }
    let skillLoaded = false;
    const definitions = [...files.definitions, ...(skill ? [skillTool(skill)] : [])];
    const callTool = async (name: string, input: unknown): Promise<ToolOutcome> => {
      if (name !== 'Skill' || skill === undefined) return files.call(name, input);
      const asked = (input as { skill?: unknown } | null)?.skill;
      if (asked !== skill.name) return { isError: true, text: `no skill named ${String(asked)}; the available skill is ${skill.name}` };
      skillLoaded = true;
      return { isError: false, text: skill.instructions };
    };
    const signal = AbortSignal.timeout(timeoutMs);
    const earlier = request.session?.continuing ? (histories.get(request.session.id) ?? []) : [];
    const messages: Message[] = [...earlier, { role: 'user', content: [{ text: request.prompt }] }];
    const steps: Trajectory['steps'] = [];
    const used: Tokens = { inputTokens: 0, outputTokens: 0 };
    let output: string | undefined;
    let iterations = 0;

    while (iterations < MAX_ITERATIONS) {
      let reply;
      try {
        reply = await sendWithRetries(
          new ConverseCommand({
            modelId: request.model,
            messages,
            system: [{ text: request.instructions ? `${BASE_PROMPT}\n\n${request.instructions}` : BASE_PROMPT }],
            toolConfig: {
              tools: definitions.map(({ name, description, inputSchema }) => ({
                toolSpec: { name, description, inputSchema: { json: inputSchema as never } },
              })),
            },
            ...decodingFor(request.model),
          }),
          signal,
        );
      } catch (error) {
        if (signal.aborted) return failure({ detail: `no reply within ${timeoutMs} ms` });
        return failure({ detail: `${(error as Error).name}: ${(error as Error).message}` });
      }
      iterations += 1;
      used.inputTokens += reply.usage?.inputTokens ?? 0;
      used.outputTokens += reply.usage?.outputTokens ?? 0;
      const spent = costOf(prices, request.model, used);
      if (spent !== undefined && spent > maxBudgetUsd) return failure({ detail: `over the budget of $${maxBudgetUsd}` });

      const assistant = reply.output?.message;
      const content: ContentBlock[] = assistant?.content ?? [];
      messages.push({ role: 'assistant', content });
      const { thoughts, answer } = separateThinking(content.flatMap((block) => block.text ?? []).join(''));
      for (const thought of thoughts) steps.push({ type: 'thought', content: thought });
      if (answer !== '') steps.push({ type: 'response', content: answer });
      const asked = content.flatMap((block) => block.toolUse ?? []);
      if (asked.length === 0) {
        output = answer;
        break;
      }

      const results: ToolResultBlock[] = [];
      for (const { toolUseId, name, input } of asked) {
        const startedAt = performance.now();
        const outcome = await callTool(name ?? '', input);
        const call: ToolCall = {
          type: 'tool_call',
          tool: name ?? '',
          arguments: (input ?? {}) as Record<string, unknown>,
          result: preview(outcome.text),
          latencyMs: performance.now() - startedAt,
          ...(outcome.isError ? { error: { message: preview(outcome.text), origin: 'agent' as const } } : {}),
        };
        steps.push(call);
        results.push({ toolUseId, content: [{ text: outcome.text }], status: outcome.isError ? 'error' : 'success' });
      }
      messages.push({ role: 'user', content: results.map((toolResult) => ({ toolResult })) });
    }

    if (output === undefined) return failure({ detail: `no answer after ${MAX_ITERATIONS} model calls` });
    if (request.session) histories.set(request.session.id, messages);
    const cost = costOf(prices, request.model, used);
    return success({
      output,
      trajectory: { iterations, steps },
      usage: { model: request.model, ...used, ...(cost === undefined ? {} : { costUsd: cost }) },
      ...(skill === undefined ? {} : { skillLoaded }),
    });
  }

  return { id: 'bedrock-agent', run };
}
