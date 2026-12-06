import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync('.github/workflows/eval.yml', 'utf8');
const command = /node dist\/cli\/main\.js (run .*)/.exec(workflow)![1]!;

describe('REQ-213: the pull request pipeline', () => {
  it('runs a suite and a config file that exist', () => {
    const [, suite] = /run (\S+\.eval\.ts)/.exec(command)!;
    const [, config] = /--config (\S+)/.exec(command)!;

    expect(existsSync(suite!)).toBe(true);
    expect(existsSync(config!)).toBe(true);
  });

  it('only uses flags the run command accepts', () => {
    const { stderr } = spawnSync(process.execPath, [resolve('src/cli/main.ts'), 'run', 'any.eval.ts', '--unknown'], { encoding: 'utf8' });
    const accepted = [...stderr.matchAll(/--[a-z]+/g)].map((match) => match[0]);

    for (const flag of command.match(/--[a-z]+/g)!) expect(accepted, flag).toContain(flag);
  });

  it('posts the markdown report that the run writes', () => {
    const written = /--markdown (\S+)/.exec(command)![1];

    expect(workflow).toContain(`--body-file ${written}`);
  });

  it('assumes an AWS role that the template creates, with no stored keys', () => {
    const template = readFileSync('infra/github-actions-bedrock.yml', 'utf8');

    expect(workflow).toContain('role-to-assume: ${{ secrets.AWS_ROLE_ARN }}');
    expect(workflow).toContain('github.actor == github.repository_owner');
    expect(workflow).not.toMatch(/aws-access-key-id|AWS_SECRET_ACCESS_KEY/i);
    expect(template).toContain('sts:AssumeRoleWithWebIdentity');
    expect(template).toContain('SubjectPrefix');
    expect(template).toContain('bedrock:InvokeModel');
  });
});
