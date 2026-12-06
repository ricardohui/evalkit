import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeHeadlessAgent } from '../../src/agent-runners/claude-headless-agent.ts';
import { temporaryDirectory } from '../support/cli.ts';
import { fakeAgentCli, type Script } from '../support/fake-agent-cli.ts';

const aSkill = () => {
  const skill = join(temporaryDirectory(), 'unit-test');
  mkdirSync(skill);
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: unit-test\n---\nrules');
  return skill;
};

async function running(script: Script, options: { skill?: string; timeoutMs?: number; shell?: 'sandboxed' } = {}) {
  const cli = fakeAgentCli({ go: script });
  const folder = temporaryDirectory();
  const runner = claudeHeadlessAgent({ command: cli.command, timeoutMs: options.timeoutMs ?? 5000, maxBudgetUsd: 0.1 });
  const result = await runner.run({ prompt: 'go', folder, model: 'haiku',
    ...(options.skill ? { skill: options.skill } : {}), ...(options.shell ? { shell: options.shell } : {}) });
  return { result, invocation: cli.invocations()[0]!, folder };
}

describe('claude headless agent runner', () => {
  it('runs restricted in the folder, with file tools only and a spending limit', async () => {
    const { invocation, folder } = await running({});

    expect(invocation.cwd.endsWith(folder.split('/').at(-1)!)).toBe(true);
    expect(invocation.args).toEqual(expect.arrayContaining(['--restricted', '--strict-mcp-config', '--no-session-persistence']));
    expect(invocation.args[invocation.args.indexOf('--tools') + 1]).toBe('Read,Write,Edit,Glob,Grep,Skill');
    expect(invocation.args[invocation.args.indexOf('--max-budget-usd') + 1]).toBe('0.1');
    expect(invocation.args).not.toContain('--plugin-dir');
  });

  it('keeps the session on disk when asked to hold a conversation, and resumes it later', async () => {
    const cli = fakeAgentCli({ go: {} });
    const runner = claudeHeadlessAgent({ command: cli.command, timeoutMs: 5000, maxBudgetUsd: 0.1 });
    const folder = temporaryDirectory();

    await runner.run({ prompt: 'go', folder, model: 'haiku', session: { id: 'abc', continuing: false } });
    await runner.run({ prompt: 'go', folder, model: 'haiku', session: { id: 'abc', continuing: true } });

    const [first, second] = cli.invocations();
    expect(first!.args).toEqual(expect.arrayContaining(['--session-id', 'abc']));
    expect(second!.args).toEqual(expect.arrayContaining(['--resume', 'abc']));
    for (const { args } of [first!, second!]) expect(args).not.toContain('--no-session-persistence');
  });

  it('REQ-216: passes instructions as a system prompt, because restricted mode ignores the folder\'s CLAUDE.md', async () => {
    const cli = fakeAgentCli({ go: {} });
    const runner = claudeHeadlessAgent({ command: cli.command, timeoutMs: 5000, maxBudgetUsd: 0.1 });

    await runner.run({ prompt: 'go', folder: temporaryDirectory(), model: 'haiku', instructions: 'You are the returns desk.' });
    await runner.run({ prompt: 'go', folder: temporaryDirectory(), model: 'haiku' });

    const [given, absent] = cli.invocations();
    expect(given!.args[given!.args.indexOf('--append-system-prompt') + 1]).toBe('You are the returns desk.');
    expect(absent!.args).not.toContain('--append-system-prompt');
  });

  it('REQ-202: gives a shell only inside a sandbox that has no network or home folder', async () => {
    process.env['SOME_API_KEY'] = 'secret';
    const { invocation } = await running({}, { shell: 'sandboxed' });
    delete process.env['SOME_API_KEY'];

    expect(invocation.args[invocation.args.indexOf('--tools') + 1]).toBe('Read,Write,Edit,Glob,Grep,Skill,Bash');
    expect(invocation.args).toContain('--restricted');
    expect(JSON.parse(invocation.args[invocation.args.indexOf('--settings') + 1]!)).toEqual({
      sandbox: {
        enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
        filesystem: { denyRead: ['~/'] },
      },
    });
    expect(invocation.env).not.toContain('SOME_API_KEY');
    expect(invocation.env).toContain('PATH');
  });

  it('returns the answer, the tool calls, usage and cost', async () => {
    const { result } = await running({
      answer: 'tests written',
      costUsd: 0.004,
      steps: [
        { tool: 'Read', input: { file_path: 'a.ts' }, result: 'code' },
        { tool: 'Bash', input: { command: 'npm test' }, result: 'No such tool', failed: true },
      ],
    });

    expect(result).toEqual({
      ok: true,
      value: {
        output: 'tests written',
        usage: { model: 'haiku', inputTokens: 152, outputTokens: 7, costUsd: 0.004 },
        trajectory: {
          iterations: 3,
          steps: [
            { type: 'tool_call', tool: 'Read', arguments: { file_path: 'a.ts' }, result: 'code' },
            { type: 'tool_call', tool: 'Bash', arguments: { command: 'npm test' }, result: 'No such tool', error: { message: 'No such tool', origin: 'agent' } },
          ],
        },
      },
    });
  });

  it('REQ-198: keeps what the agent said between tool calls, in order', async () => {
    const { result } = await running({
      steps: [{ say: 'Reading first.' }, { tool: 'Read', input: {}, result: 'x'.repeat(2100) }, { say: 'Done.' }],
    });

    const steps = result.ok ? result.value.trajectory.steps : [];
    expect(steps.map((step) => (step.type === 'tool_call' ? step.tool : step.content))).toEqual(['Reading first.', 'Read', 'Done.']);
    expect(steps[1]).toMatchObject({ result: `${'x'.repeat(2000)}\n[cut: 100 more characters]` });
  });

  it('installs the skill and reports whether it was loaded', async () => {
    const skill = aSkill();
    const load = { tool: 'Skill', input: { skill: 'evalskill:unit-test' } };

    const used = await running({ steps: [load] }, { skill });
    const ignored = await running({}, { skill });

    expect(used.invocation.skills).toEqual(['unit-test']);
    expect(used.result).toMatchObject({ value: { skillLoaded: true } });
    expect(ignored.result).toMatchObject({ value: { skillLoaded: false } });
  });

  it.each<[string, Script, string]>([
    ['a run that hit its limit', { fails: 'budget reached' }, 'budget reached'],
    ['output that is not a stream of events', { raw: 'Not logged in' }, 'Not logged in'],
    ['silence', { hangs: true }, 'no reply within'],
  ])('fails on %s', async (_, script, detail) => {
    const { result } = await running(script, script.hangs ? { timeoutMs: 500 } : {});

    expect(!result.ok && result.error.detail).toContain(detail);
  });

  it('explains a skill folder without SKILL.md', async () => {
    const { result } = await running({}, { skill: temporaryDirectory() }).catch((error) => ({ result: { ok: false, error: { detail: String(error) } } as const }));

    expect(!result.ok && result.error.detail).toContain('SKILL.md');
  });
});
