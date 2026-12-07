import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { temporaryDirectory } from '../support/cli.ts';
import { FAKE_AWS_ENVIRONMENT } from '../support/fake-agentcore.ts';
import { fakeBedrock } from '../support/fake-bedrock.ts';

const MODEL = 'us.amazon.nova-lite-v1:0';

const evalkit = (args: string[], cwd: string) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, [resolve('src/cli/main.ts'), ...args], { cwd, env: { ...process.env, ...FAKE_AWS_ENVIRONMENT } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => done({ status, stdout, stderr }));
  });

const usage = { inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };
const callsTool = (name: string, input: object) => ({
  body: { output: { message: { role: 'assistant', content: [{ toolUse: { toolUseId: `t-${name}`, name, input } }] } }, stopReason: 'tool_use', usage },
});
const says = (text: string) => ({ body: { output: { message: { role: 'assistant', content: [{ text }] } }, stopReason: 'end_turn', usage } });

const SUITE = `
import { caseOf, checks, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';

const skipped = failureMode({ id: 'skill_skipped', title: 'The skill was not loaded' });
const noTests = failureMode({ id: 'no_tests', title: 'No test file was written' });

export default defineSuite({
  id: 'skill-on-bedrock',
  target: targets.headlessAgent({ harness: 'bedrock', model: '${MODEL}', skillDir: 'skill', repoDir: 'repo' }),
  failureModes: [skipped, noTests],
  cases: [caseOf({ id: 'cart', input: { userMessage: 'Write tests for src/cart.ts' } })],
  assessors: [
    codeAssessor({ name: 'loaded', failureMode: skipped.id, score: checks.skillLoaded() }),
    codeAssessor({ name: 'written', failureMode: noTests.id, score: checks.filesWritten(['tests/cart.spec.ts']) }),
  ],
  thresholds: { skill_skipped: { minPassRate: 1 }, no_tests: { minPassRate: 1 } },
});
`;

const open: Array<{ close(): void }> = [];
afterEach(() => open.splice(0).forEach((fake) => fake.close()));

async function aProject(script: Array<{ body: object }>) {
  let turn = 0;
  const bedrock = await fakeBedrock(() => script[Math.min(turn++, script.length - 1)]!);
  open.push(bedrock);
  const cwd = temporaryDirectory();
  mkdirSync(join(cwd, 'skill'));
  writeFileSync(join(cwd, 'skill', 'SKILL.md'), '---\nname: unit-test\ndescription: Write unit tests.\n---\n\nPut tests in tests/<module>.spec.ts.\n');
  mkdirSync(join(cwd, 'repo', 'src'), { recursive: true });
  writeFileSync(join(cwd, 'repo', 'src', 'cart.ts'), 'export const total = () => 0;\n');
  writeFileSync(join(cwd, 'skill-on-bedrock.eval.ts'), SUITE);
  writeFileSync(join(cwd, 'evalkit.config.json'), JSON.stringify({
    bedrock: { region: 'us-east-1', endpoint: bedrock.endpoint },
    prices: { [MODEL]: { inputPerMillion: 0.06, outputPerMillion: 0.24 } },
  }));
  const saved = () => {
    const folder = join(cwd, 'results');
    return JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  };
  return { cwd, bedrock, saved };
}

describe('REQ-218: a skill evaluated with a Bedrock model, end to end', () => {
  it('runs the agent through the real wiring, loads the skill, writes the tests and passes the gate', async () => {
    const { cwd, saved, bedrock } = await aProject([
      callsTool('Skill', { skill: 'unit-test' }),
      callsTool('Write', { path: 'tests/cart.spec.ts', content: "test('should total', () => {});" }),
      says('I wrote the tests.'),
    ]);

    const run = await evalkit(['run', 'skill-on-bedrock.eval.ts', '--gate'], cwd);

    expect(run.stdout).toContain('known failure modes held');
    expect(run.status).toBe(0);
    expect(bedrock.calls[0]!.body.toolConfig.tools.map((entry: any) => entry.toolSpec.name)).toContain('Skill');
    expect(saved().trials[0]).toMatchObject({
      output: 'I wrote the tests.',
      usage: [{ model: MODEL, inputTokens: 3000, outputTokens: 1500 }],
    });
    expect(saved().costUsd).toBeGreaterThan(0);
  });

  it('fails the gate on the failure mode when the agent never loads the skill', async () => {
    const { cwd } = await aProject([
      callsTool('Write', { path: 'tests/cart.spec.ts', content: "test('t', () => {});" }),
      says('Done.'),
    ]);

    const run = await evalkit(['run', 'skill-on-bedrock.eval.ts', '--gate'], cwd);

    expect(run.stdout).toContain('GATE FAILED: skill_skipped');
    expect(run.status).toBe(1);
  });
});
