import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { ModelFailure, ModelReply, ModelRequest, ModelRunner, ModelSetting } from './model-runner.ts';

const replySchema = z.object({
  type: z.literal('result'),
  is_error: z.boolean(),
  result: z.string(),
  total_cost_usd: z.number().optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_creation_input_tokens: z.number().default(0),
      cache_read_input_tokens: z.number().default(0),
    })
    .optional(),
});

const UNSUPPORTED_SETTINGS: readonly ModelSetting[] = ['temperature', 'maxOutputTokens'];

// Keeps the user's hooks, skills, CLAUDE.md, MCP servers and tools out of the call under test.
const ISOLATION_ARGUMENTS = ['--safe-mode', '--strict-mcp-config', '--tools', ''];

export function claudeHeadless(options: { command: string; timeoutMs: number }): ModelRunner {
  return {
    id: 'claude-headless',
    async complete(request) {
      const startedAt = performance.now();
      const execution = await execute(options.command, argumentsFor(request), request, options.timeoutMs);
      if (!execution.ok) return execution;
      return readReply(execution.value, request, performance.now() - startedAt);
    },
  };
}

function argumentsFor({ model, systemPrompt }: ModelRequest): string[] {
  return [
    '-p', '--output-format', 'json', '--no-session-persistence',
    ...ISOLATION_ARGUMENTS,
    '--model', model,
    ...(systemPrompt === undefined ? [] : ['--system-prompt', systemPrompt]),
  ];
}

type Execution = { stdout: string; stderr: string; exitCode: number | null };

function execute(
  command: string,
  args: string[],
  request: ModelRequest,
  timeoutMs: number,
): Promise<Result<Execution, ModelFailure>> {
  return new Promise((resolve) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;
    const child = spawn(command, args, { cwd: tmpdir(), signal, killSignal: 'SIGKILL' });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.stdin.on('error', () => {});
    child.on('error', (error) =>
      resolve(
        signal.aborted
          ? failure({ kind: 'timeout', detail: `no reply within ${timeoutMs} ms` })
          : failure({ kind: 'unavailable', detail: error.message }),
      ),
    );
    child.on('close', (exitCode) => resolve(success({ stdout, stderr, exitCode })));
    child.stdin.end(request.prompt);
  });
}

function readReply(
  { stdout, stderr, exitCode }: Execution,
  request: ModelRequest,
  latencyMs: number,
): Result<ModelReply, ModelFailure> {
  if (stdout.trim() === '') {
    return failure({ kind: 'unavailable', detail: `exit ${exitCode}: ${stderr.trim()}` });
  }
  let document: unknown;
  try {
    document = JSON.parse(stdout);
  } catch {
    return failure({ kind: 'unreadable-reply', detail: stdout.slice(0, 200) });
  }
  const parsed = replySchema.safeParse(document);
  if (!parsed.success) return failure({ kind: 'unreadable-reply', detail: z.prettifyError(parsed.error) });

  const { is_error, result, usage, total_cost_usd } = parsed.data;
  if (is_error) return failure({ kind: 'rejected', detail: result });
  if (!usage) return failure({ kind: 'unreadable-reply', detail: 'reply has no usage' });

  return success({
    text: result,
    usage: {
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
    },
    ...(total_cost_usd === undefined ? {} : { costUsd: total_cost_usd }),
    latencyMs,
    settingsNotApplied: UNSUPPORTED_SETTINGS.filter((setting) => request[setting] !== undefined),
  });
}
