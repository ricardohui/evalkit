import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';

function running(suite: string, ...args: string[]) {
  const cwd = temporaryDirectory();
  writeFileSync(join(cwd, 'evalkit.config.json'), '{}');
  return harness(['run', resolve(suite), ...args], { cwd });
}

describe('the example suites', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('holds the support agent failure modes offline, with the improved prompt only', () => {
    const suite = 'examples/support-agent/support-agent.eval.ts';

    expect(running(suite, '--gate').stdout).toContain('known failure modes held');
    vi.stubEnv('PROMPT', 'initial');
    expect(running(suite, '--gate').stdout).toContain('GATE FAILED: wrong_tools');
  });

  it.each([
    'examples/skill-eval/unit-test.eval.ts',
    'examples/agentcore-support-agent/eval/support-agent.eval.mts',
  ])('loads %s without calling anything', (suite) => {
    vi.stubEnv('AGENT_ARN', 'arn:aws:bedrock-agentcore:us-east-1:123456789012:runtime/stand-in');

    const { stderr } = running(suite, '--case', 'no-such-case');

    expect(stderr).toBe('no case has the id no-such-case\n');
  });
});
