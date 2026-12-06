import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Step =
  | { tool: string; input: Record<string, unknown>; result?: string; failed?: boolean }
  | { write: string; content: string }
  | { say: string };

export type Script = { steps?: Step[]; answer?: string; costUsd?: number; fails?: string; raw?: string; hangs?: boolean };

// Emits events shaped like `claude -p --output-format stream-json --verbose`, and writes
// files into its working folder as the real agent would. Scripts are picked by prompt.
export function fakeAgentCli(scripts: Record<string, Script>) {
  const directory = mkdtempSync(join(tmpdir(), 'fake-agent-'));
  const command = join(directory, 'claude');
  const log = join(directory, 'invocations.jsonl');
  writeFileSync(log, '');
  writeFileSync(
    command,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const scripts = ${JSON.stringify(scripts)};
const prompt = fs.readFileSync(0, 'utf8');
const args = process.argv.slice(2);
const at = args.indexOf('--plugin-dir');
const skills = at === -1 ? [] : fs.readdirSync(path.join(args[at + 1], 'skills'));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt, cwd: process.cwd(), files: fs.readdirSync('.'), skills, env: Object.keys(process.env) }) + '\\n');
const script = scripts[prompt] ?? {};
const say = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
if (script.hangs) setTimeout(() => {}, 60000);
else if (script.raw !== undefined) process.stdout.write(script.raw);
else {
  say({ type: 'system', subtype: 'init', model: 'm' });
  (script.steps ?? []).forEach((step, index) => {
    if (step.say) {
      say({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: step.say }] } });
      return;
    }
    if (step.write) {
      fs.mkdirSync(path.dirname(step.write), { recursive: true });
      fs.writeFileSync(step.write, step.content);
      return;
    }
    say({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't' + index, name: step.tool, input: step.input }] } });
    say({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't' + index, content: step.result ?? 'ok', is_error: step.failed ?? false }] } });
  });
  say({
    type: 'result', subtype: script.fails ? 'error_max_budget_usd' : 'success', is_error: Boolean(script.fails),
    ...(script.fails ? { errors: [script.fails] } : { result: script.answer ?? 'done' }),
    num_turns: 3, total_cost_usd: script.costUsd ?? 0.003,
    usage: { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 7 },
  });
}
`,
  );
  chmodSync(command, 0o755);
  return {
    command,
    invocations: (): { args: string[]; prompt: string; cwd: string; files: string[]; skills: string[]; env: string[] }[] =>
      readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}
