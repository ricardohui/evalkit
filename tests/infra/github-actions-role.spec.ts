import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const template = readFileSync('infra/github-actions-bedrock.yml', 'utf8');
const actionsGranted = [...template.matchAll(/^\s+Action:\s*(.+)$/gm)].flatMap((match) => match[1]!.match(/[a-z-]+:[A-Za-z]+/g) ?? []);
const resourcesGranted = [...template.matchAll(/^\s+- !Sub (arn:\S+)/gm)].map((match) => match[1]!);

describe('REQ-213: the role GitHub Actions assumes', () => {
  it('is assumed only by pull requests and main of one repository, with no stored keys', () => {
    expect(template).toContain('${SubjectPrefix}:pull_request');
    expect(template).toContain('${SubjectPrefix}:ref:refs/heads/main');
    expect(template.match(/\$\{SubjectPrefix\}:/g)).toHaveLength(2);
    expect(template).not.toMatch(/AccessKey|SecretAccessKey/i);
  });

  it('lets the examples call the Nova models they use, and no Claude model', () => {
    expect(actionsGranted).toContain('bedrock:InvokeModel');
    for (const model of ['nova-lite-v1:0', 'nova-pro-v1:0', 'nova-2-lite-v1:0']) {
      expect(resourcesGranted).toContain(`arn:\${AWS::Partition}:bedrock:\${AWS::Region}:\${AWS::AccountId}:inference-profile/us.amazon.${model}`);
      expect(resourcesGranted).toContain(`arn:\${AWS::Partition}:bedrock:*::foundation-model/amazon.${model}`);
    }
    expect(template).not.toMatch(/anthropic|claude/i);
  });

  it('lets the AgentCore example invoke its own runtime and read the trace log group, and nothing else', () => {
    expect(actionsGranted).toEqual(expect.arrayContaining(['bedrock-agentcore:InvokeAgentRuntime', 'logs:FilterLogEvents']));
    expect(resourcesGranted).toContain('arn:${AWS::Partition}:bedrock-agentcore:${AWS::Region}:${AWS::AccountId}:runtime/evalkit_support_agent-*');
    expect(resourcesGranted).toContain('arn:${AWS::Partition}:bedrock-agentcore:${AWS::Region}:${AWS::AccountId}:runtime/evalkit_support_agent-*/runtime-endpoint/*');
    expect(resourcesGranted).toContain('arn:${AWS::Partition}:logs:${AWS::Region}:${AWS::AccountId}:log-group:aws/spans:*');
    expect([...new Set(actionsGranted)].sort()).toEqual([
      'bedrock-agentcore:InvokeAgentRuntime', 'bedrock:InvokeModel', 'logs:FilterLogEvents', 'sts:AssumeRoleWithWebIdentity',
    ]);
  });

  it('grants nothing on every resource', () => {
    expect(template).not.toMatch(/Resource:\s*['"]?\*['"]?\s*$/m);
  });
});
