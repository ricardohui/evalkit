import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Behaviour =
  | { kind: 'answers'; byPrompt: Record<string, string> }
  | { kind: 'prints'; stdout: string; exitCode?: number }
  | { kind: 'hangs' }
  // A judge that fails any answer containing the word.
  | { kind: 'judges'; failsOn: string };

export type FakeClaude = {
  command: string;
  invocations(): { args: string[]; prompt: string; cwd: string }[];
};

const reply = `(result) => JSON.stringify({
  type: 'result', subtype: 'success', is_error: false, result, total_cost_usd: 0.002,
  usage: { input_tokens: 2, cache_creation_input_tokens: 100, cache_read_input_tokens: 50, output_tokens: 7 },
})`;

export function fakeClaude(behaviour: Behaviour): FakeClaude {
  const directory = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const command = join(directory, 'claude');
  const log = join(directory, 'invocations.jsonl');
  writeFileSync(log, '');
  writeFileSync(
    command,
    `#!/usr/bin/env node
const fs = require('node:fs');
const behaviour = ${JSON.stringify(behaviour)};
const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: process.argv.slice(2), prompt, cwd: process.cwd() }) + '\\n');
if (behaviour.kind === 'hangs') setTimeout(() => {}, 60000);
else if (behaviour.kind === 'prints') { process.stdout.write(behaviour.stdout); process.exitCode = behaviour.exitCode ?? 0; }
else if (behaviour.kind === 'judges') {
  const answer = /<answer-[0-9a-f]+>\\n([\\s\\S]*?)\\n<\\/answer-/.exec(prompt)[1];
  const verdict = answer.includes(behaviour.failsOn) ? 'Fail' : 'Pass';
  process.stdout.write((${reply})(JSON.stringify({ reasoning: 'says ' + answer, answer: verdict })));
}
else process.stdout.write((${reply})(behaviour.byPrompt[prompt] ?? 'no idea'));
`,
  );
  chmodSync(command, 0o755);
  return {
    command,
    invocations: () =>
      readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
  };
}
