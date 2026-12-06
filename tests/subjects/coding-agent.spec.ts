import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { claudeHeadlessAgent } from '../../src/agent-runners/claude-headless-agent.ts';
import { codingAgentSubject } from '../../src/subjects/coding-agent.ts';
import { fakeAgentCli } from '../support/fake-agent-cli.ts';

const aCodingAgent = (scripts: Parameters<typeof fakeAgentCli>[0]) => {
  const cli = fakeAgentCli(scripts);
  const runner = claudeHeadlessAgent({ command: cli.command, timeoutMs: 5000, maxBudgetUsd: 0.1 });
  return { cli, subject: codingAgentSubject(runner, { model: 'haiku' }) };
};

describe('coding agent in a conversation', () => {
  it('continues one session in one folder, so later turns see earlier work', async () => {
    const { cli, subject } = aCodingAgent({
      'write it': { steps: [{ write: 'notes.md', content: 'draft' }], answer: 'Written. Shall I add tests?' },
      'yes': { answer: 'Added.' },
    });

    const opened = await subject.converse!({});
    const conversation = opened.ok ? opened.value : undefined;
    const first = await conversation?.say('write it');
    const second = await conversation?.say('yes');

    const [firstRun, secondRun] = cli.invocations();
    expect(firstRun!.args).toContain('--session-id');
    expect(firstRun!.args).not.toContain('--no-session-persistence');
    expect(secondRun!.args[secondRun!.args.indexOf('--resume') + 1]).toBe(firstRun!.args[firstRun!.args.indexOf('--session-id') + 1]);
    expect(secondRun!.cwd).toBe(firstRun!.cwd);
    expect(secondRun!.files).toContain('notes.md');
    expect(first?.ok && first.value.files).toEqual({ 'notes.md': 'draft' });
    expect(second).toMatchObject({ ok: true, value: { output: 'Added.' } });
  });

  it('REQ-216: gives every turn the same instructions', async () => {
    const cli = fakeAgentCli({ hi: { answer: 'ok' } });
    const runner = claudeHeadlessAgent({ command: cli.command, timeoutMs: 5000, maxBudgetUsd: 0.1 });
    const subject = codingAgentSubject(runner, { model: 'haiku', instructions: 'Ask for the order number.' });

    const opened = await subject.converse!({});
    const conversation = opened.ok ? opened.value : undefined;
    await conversation?.say('hi');
    await conversation?.say('hi');

    for (const { args } of cli.invocations()) expect(args[args.indexOf('--append-system-prompt') + 1]).toBe('Ask for the order number.');
  });

  it('removes the folder when the conversation ends', async () => {
    const { cli, subject } = aCodingAgent({ go: { answer: 'ok' } });

    const opened = await subject.converse!({});
    const conversation = opened.ok ? opened.value : undefined;
    await conversation?.say('go');
    const folder = cli.invocations()[0]!.cwd;
    expect(existsSync(folder)).toBe(true);
    await conversation?.end();

    expect(existsSync(folder)).toBe(false);
  });
});
