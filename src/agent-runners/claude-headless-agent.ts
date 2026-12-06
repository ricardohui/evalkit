import { spawn } from 'node:child_process';
import { access, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import type { ToolCall, Trajectory } from '../subjects/trajectory.ts';
import type { AgentFailure, AgentReply, AgentRequest, AgentRunner } from './agent-runner.ts';

// No web. --restricted also confines these file tools to the working folder.
const TOOLS = 'Read,Write,Edit,Glob,Grep,Skill';
const PLUGIN = 'evalskill';
// An OS sandbox for the shell: no network, no home folder, no way to retry outside it.
const SANDBOX = JSON.stringify({
  sandbox: {
    enabled: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    failIfUnavailable: true,
    filesystem: { denyRead: ['~/'] },
  },
});
// A shell prints its environment into the saved trace.
const SECRET_NAME = /key|token|secret|passw|credential|^aws_/i;

const environmentFor = ({ shell }: AgentRequest) =>
  shell ? Object.fromEntries(Object.entries(process.env).filter(([name]) => !SECRET_NAME.test(name))) : process.env;
const RESULT_PREVIEW = 2000;

const blockSchema = z.looseObject({
  type: z.string(),
  id: z.string().optional(),
  name: z.string().optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  tool_use_id: z.string().optional(),
  content: z.unknown().optional(),
  text: z.string().optional(),
  is_error: z.boolean().optional(),
});

const eventSchema = z.looseObject({
  type: z.string(),
  message: z.looseObject({ content: z.union([z.string(), z.array(blockSchema)]) }).optional(),
});

const resultSchema = z.object({
  is_error: z.boolean(),
  subtype: z.string(),
  result: z.string().optional(),
  errors: z.array(z.string()).optional(),
  num_turns: z.number(),
  total_cost_usd: z.number().optional(),
  usage: z.object({
    input_tokens: z.number(),
    output_tokens: z.number(),
    cache_creation_input_tokens: z.number().default(0),
    cache_read_input_tokens: z.number().default(0),
  }),
});

export function claudeHeadlessAgent(options: { command: string; timeoutMs: number; maxBudgetUsd: number }): AgentRunner {
  return {
    id: 'claude-headless-agent',
    async run(request) {
      let plugin: string | undefined;
      try {
        if (request.skill !== undefined) {
          const wrapped = await pluginAround(request.skill);
          if (!wrapped.ok) return wrapped;
          plugin = wrapped.value;
        }
        const printed = await execute(options, argumentsFor(request, options.maxBudgetUsd, plugin), request);
        return printed.ok ? readStream(printed.value, request) : printed;
      } finally {
        if (plugin) await rm(plugin, { recursive: true, force: true });
      }
    },
  };
}

// A skill is only picked up under --restricted when it arrives as part of a plugin.
async function pluginAround(skill: string): Promise<Result<string, AgentFailure>> {
  const folder = resolve(skill);
  try {
    await access(join(folder, 'SKILL.md'));
  } catch {
    return failure({ detail: `${skill} has no SKILL.md` });
  }
  const plugin = await mkdtemp(join(tmpdir(), 'evalkit-plugin-'));
  await mkdir(join(plugin, '.claude-plugin'));
  await writeFile(join(plugin, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: PLUGIN, version: '0.0.0' }));
  await cp(folder, join(plugin, 'skills', basename(folder)), { recursive: true });
  return success(plugin);
}

const sessionArguments = ({ session }: AgentRequest): string[] =>
  !session ? ['--no-session-persistence'] : [session.continuing ? '--resume' : '--session-id', session.id];

const argumentsFor = (request: AgentRequest, maxBudgetUsd: number, plugin: string | undefined): string[] => [
  '-p', '--output-format', 'stream-json', '--verbose', ...sessionArguments(request),
  '--restricted', '--strict-mcp-config',
  '--tools', request.shell ? `${TOOLS},Bash` : TOOLS, '--allowedTools', 'Skill',
  ...(request.shell ? ['--settings', SANDBOX] : []),
  '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
  '--model', request.model,
  ...(request.instructions ? ['--append-system-prompt', request.instructions] : []),
  '--max-budget-usd', String(maxBudgetUsd),
  ...(plugin ? ['--plugin-dir', plugin] : []),
];

type Printed = { stdout: string; stderr: string; exitCode: number | null };

function execute(
  { command, timeoutMs }: { command: string; timeoutMs: number },
  args: string[],
  request: AgentRequest,
): Promise<Result<Printed, AgentFailure>> {
  const { folder, prompt } = request;
  return new Promise((done) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const child = spawn(command, args, { cwd: folder, env: environmentFor(request), signal, killSignal: 'SIGKILL' });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.stdin.on('error', () => {});
    child.on('error', (error) => done(failure({ detail: signal.aborted ? `no reply within ${timeoutMs} ms` : error.message })));
    child.on('close', (exitCode) => done(success({ stdout, stderr, exitCode })));
    child.stdin.end(prompt);
  });
}

function readStream(
  { stdout, stderr, exitCode }: Printed,
  { model, skill }: AgentRequest,
): Result<AgentReply, AgentFailure> {
  const calls = new Map<string, ToolCall>();
  const steps: Trajectory['steps'] = [];
  let final: z.infer<typeof resultSchema> | undefined;
  let skillLoaded = false;
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;
    let document: unknown;
    try {
      document = JSON.parse(line);
    } catch {
      return failure({ detail: `unreadable output: ${line.slice(0, 200)}` });
    }
    const event = eventSchema.safeParse(document);
    if (!event.success) continue;
    if (event.data.type === 'result') {
      const parsed = resultSchema.safeParse(document);
      if (!parsed.success) return failure({ detail: `unreadable result: ${z.prettifyError(parsed.error)}` });
      final = parsed.data;
      continue;
    }
    const content = event.data.message?.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (block.type === 'tool_use' && block.id && block.name) {
        const call: ToolCall = { type: 'tool_call', tool: block.name, arguments: block.input ?? {} };
        calls.set(block.id, call);
        steps.push(call);
        if (block.name === 'Skill' && String(block.input?.['skill']).startsWith(`${PLUGIN}:`)) skillLoaded = true;
      }
      // Only the agent's own words; user events repeat the prompt and tool results.
      if (event.data.type === 'assistant' && block.type === 'text' && block.text) {
        steps.push({ type: 'response', content: block.text });
      }
      if (block.type === 'tool_result' && block.tool_use_id) record(calls.get(block.tool_use_id), block);
    }
  }
  if (!final) return failure({ detail: `no result, exit ${exitCode}: ${stderr.trim() || stdout.slice(0, 200)}` });
  if (final.is_error) return failure({ detail: final.errors?.join('; ') || final.result || final.subtype });

  const { usage, total_cost_usd, num_turns } = final;
  return success({
    output: final.result ?? '',
    trajectory: { iterations: num_turns, steps },
    usage: {
      model,
      inputTokens: usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens,
      outputTokens: usage.output_tokens,
      ...(total_cost_usd === undefined ? {} : { costUsd: total_cost_usd }),
    },
    ...(skill === undefined ? {} : { skillLoaded }),
  });
}

function record(call: ToolCall | undefined, { content, is_error }: z.infer<typeof blockSchema>) {
  if (!call) return;
  const whole = typeof content === 'string' ? content : JSON.stringify(content ?? '');
  const text = whole.length > RESULT_PREVIEW
    ? `${whole.slice(0, RESULT_PREVIEW)}\n[cut: ${whole.length - RESULT_PREVIEW} more characters]`
    : whole;
  call.result = text;
  if (is_error) call.error = { message: text, origin: 'agent' };
}
