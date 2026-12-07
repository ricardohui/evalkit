import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/eval.yml', 'utf8');
const commands = [...workflow.matchAll(/node dist\/cli\/main\.js (run .*)/g)].map((match) => match[1]!);
const suiteOf = (command: string) => /run (\S+\.eval\.m?ts)/.exec(command)![1]!;

describe('REQ-219: the pull request pipeline runs both examples', () => {
  it('runs the skill example and the AgentCore example, each with a suite and a config that exist', () => {
    expect(commands.map(suiteOf)).toEqual([
      'examples/skill-eval/unit-test.eval.ts',
      'examples/agentcore-support-agent/eval/support-agent.eval.mts',
    ]);
    for (const command of commands) {
      expect(existsSync(suiteOf(command)), command).toBe(true);
      expect(existsSync(/--config (\S+)/.exec(command)![1]!), command).toBe(true);
    }
  });

  it('gates every run, and only uses flags the run command accepts', () => {
    const { stderr } = spawnSync(process.execPath, [resolve('src/cli/main.ts'), 'run', 'any.eval.ts', '--unknown'], { encoding: 'utf8' });
    const accepted = [...stderr.matchAll(/--[a-z]+/g)].map((match) => match[0]);

    for (const command of commands) {
      expect(command).toContain('--gate');
      for (const flag of command.match(/--[a-z]+/g)!) expect(accepted, flag).toContain(flag);
    }
  });

  it('posts one comment made of the reports that the runs write', () => {
    const written = commands.map((command) => /--markdown (\S+)/.exec(command)![1]!);

    expect(new Set(written).size).toBe(commands.length);
    expect(workflow).toContain(`cat ${written.join(' ')} > report.md`);
    expect(workflow).toContain('--body-file report.md');
  });

  it('still runs the second example, and reports both, when the first fails its gate', () => {
    expect(workflow).toMatch(/name: Run the AgentCore suite\n\s+if: always\(\)/);
  });

  it('gives the AgentCore run its runtime from a secret, never from the repository', () => {
    expect(workflow).toContain('AGENT_ARN: ${{ secrets.AGENT_RUNTIME_ARN }}');
    expect(workflow).not.toMatch(/runtime\/evalkit_support_agent-\w+/);
  });

  it('assumes an AWS role with no stored keys, for the owner\'s own pull requests only', () => {
    expect(workflow).toContain('role-to-assume: ${{ secrets.AWS_ROLE_ARN }}');
    expect(workflow).toContain('github.actor == github.repository_owner');
    expect(workflow).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(workflow).not.toMatch(/aws-access-key-id|AWS_SECRET_ACCESS_KEY/i);
  });
});
