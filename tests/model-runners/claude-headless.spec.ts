import { describe, expect, it } from 'vitest';
import { claudeHeadless } from '../../src/model-runners/claude-headless.ts';
import { fakeClaude } from '../support/fake-claude.ts';

const complete = (command: string, timeoutMs = 10_000) =>
  claudeHeadless({ command, timeoutMs }).complete({ model: 'm', prompt: 'hello', systemPrompt: 'be brief' });

const failureKind = async (stdout: string, exitCode = 0) => {
  const result = await complete(fakeClaude({ kind: 'prints', stdout, exitCode }).command);
  return result.ok ? 'ok' : result.error.kind;
};

describe('claude headless model runner', () => {
  it('counts cached tokens as input and keeps the reported cost', async () => {
    const result = await complete(fakeClaude({ kind: 'answers', byPrompt: { hello: 'hi' } }).command);

    expect(result).toMatchObject({
      ok: true,
      value: { text: 'hi', usage: { inputTokens: 152, outputTokens: 7 }, costUsd: 0.002, settingsNotApplied: [] },
    });
  });

  it('runs isolated from user settings and tools, outside the project', async () => {
    const claude = fakeClaude({ kind: 'answers', byPrompt: {} });

    await complete(claude.command);

    const [invocation] = claude.invocations();
    expect(invocation?.args).toEqual([
      '-p', '--output-format', 'json', '--no-session-persistence', '--safe-mode', '--strict-mcp-config',
      '--tools', '', '--model', 'm', '--system-prompt', 'be brief',
    ]);
    expect(invocation?.prompt).toBe('hello');
    expect(invocation?.cwd).not.toBe(process.cwd());
  });

  it('reports temperature and output limit as not applied', async () => {
    const claude = fakeClaude({ kind: 'answers', byPrompt: {} });

    const result = await claudeHeadless({ command: claude.command, timeoutMs: 10_000 }).complete({
      model: 'm', prompt: 'hello', temperature: 0, maxOutputTokens: 10,
    });

    expect(result).toMatchObject({ ok: true, value: { settingsNotApplied: ['temperature', 'maxOutputTokens'] } });
  });

  it('translates failures into typed errors', async () => {
    expect(await failureKind('not json')).toBe('unreadable-reply');
    expect(await failureKind('{"unexpected":true}')).toBe('unreadable-reply');
    expect(await failureKind('{"type":"result","is_error":true,"result":"bad model"}', 1)).toBe('rejected');
    expect(await failureKind('', 1)).toBe('unavailable');
  });

  it('reports a missing command as unavailable', async () => {
    expect(await complete('/nowhere/claude')).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
  });

  it('gives up after the timeout', async () => {
    const result = await complete(fakeClaude({ kind: 'hangs' }).command, 200);

    expect(result).toMatchObject({ ok: false, error: { kind: 'timeout' } });
  });
});
