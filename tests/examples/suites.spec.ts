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

  it.each([
    'examples/skill-eval/unit-test.eval.ts',
    'examples/agentcore-support-agent/eval/support-agent.eval.mts',
  ])('loads %s without calling anything', (suite) => {
    vi.stubEnv('AGENT_ARN', 'arn:aws:bedrock-agentcore:us-east-1:123456789012:runtime/stand-in');

    const { stderr } = running(suite, '--case', 'no-such-case');

    expect(stderr).toBe('no case has the id no-such-case\n');
  });

  describe('the skill example', () => {
    const skillSuite = async () => {
      vi.resetModules();
      return (await import('../../examples/skill-eval/unit-test.eval.ts')).default;
    };
    const judges = (suite: Awaited<ReturnType<typeof skillSuite>>) => suite.assessors.filter((assessor) => assessor.kind === 'judge');

    it('runs a Nova Pro agent on Bedrock by default, judged by Nova 2 Lite, a different model, so it behaves the same in CI', async () => {
      const suite = await skillSuite();

      expect(suite.target).toMatchObject({ label: 'headlessAgent bedrock', model: 'us.amazon.nova-pro-v1:0' });
      expect(judges(suite).map(({ provider, model }) => ({ provider, model }))).toEqual([{ provider: 'bedrock', model: 'us.amazon.nova-2-lite-v1:0' }]);
    });

    it('gates the failure modes that held steady, and only reports the ones that did not', async () => {
      const suite = await skillSuite();

      expect(Object.keys(suite.thresholds ?? {}).sort()).toEqual(['edited_source', 'rules_ignored', 'skill_misfired', 'wrong_answer']);
      expect(suite.thresholds).toMatchObject({ rules_ignored: { minPassRate: 0.6, minTrials: 3 } });
    });

    it('takes another agent model from AGENT_MODEL', async () => {
      vi.stubEnv('AGENT_MODEL', 'us.amazon.nova-lite-v1:0');
      const suite = await skillSuite();

      expect(suite.target).toMatchObject({ label: 'headlessAgent bedrock', model: 'us.amazon.nova-lite-v1:0' });
    });

    it('runs Claude Code with a shell and a Claude judge when HARNESS=claude', async () => {
      vi.stubEnv('HARNESS', 'claude');
      const suite = await skillSuite();

      expect(suite.target).toMatchObject({ label: 'headlessAgent claude', model: 'claude-haiku-5-5' });
      expect(judges(suite).map(({ provider, model }) => ({ provider, model }))).toEqual([{ provider: 'claude', model: 'claude-sonnet-5-5' }]);
    });
  });
});
