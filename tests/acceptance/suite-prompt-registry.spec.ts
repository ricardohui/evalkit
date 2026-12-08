import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';
import { fakeAgentCli } from '../support/fake-agent-cli.ts';

const version = (label: string, text: string) => ({ label, text, author: 'ric', changelog: `made ${label}`, createdAt: '2026-12-07T00:00:00.000Z' });

const suiteUsing = (targetOptions: string) => `
import { caseOf, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';
const fine = failureMode({ id: 'fine', title: 'Nothing went wrong' });
export default defineSuite({
  id: 'prompted',
  target: targets.headlessAgent({ harness: 'claude', model: 'agent-model', ${targetOptions} }),
  failureModes: [fine],
  cases: [caseOf({ id: 'hello', input: { userMessage: 'hello' } })],
  assessors: [codeAssessor({ name: 'always', failureMode: 'fine', score: () => ({ passed: true, reason: 'ok' }) })],
});
`;

function project(targetOptions: string) {
  const cwd = temporaryDirectory();
  mkdirSync(join(cwd, 'prompts'));
  writeFileSync(join(cwd, 'prompts/support.json'), JSON.stringify([version('v1', 'Be brief.'), version('v2', 'Always cite the policy.')]));
  writeFileSync(join(cwd, 'prompted.eval.ts'), suiteUsing(targetOptions));
  const agent = fakeAgentCli({});
  const run = () => harness(['run', 'prompted.eval.ts'], { cwd, claudeCommand: agent.command });
  const result = () => {
    const folder = join(cwd, 'results');
    return JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  };
  return { run, agent, result };
}

const instructionsGiven = (args: string[]) => args[args.indexOf('--append-system-prompt') + 1];

describe('REQ-222: a suite uses a registered prompt version', () => {
  it('gives the agent the text of the named version, and records which version it was', () => {
    const { run, agent, result } = project(`prompt: 'support@v1'`);

    const { status } = run();

    expect(status).toBe(0);
    expect(instructionsGiven(agent.invocations()[0]!.args)).toBe('Be brief.');
    expect(result().target.prompt).toBe('support@v1');
  });

  it('takes the latest version when none is named, and records the version it took', () => {
    const { run, agent, result } = project(`prompt: 'support'`);

    run();

    expect(instructionsGiven(agent.invocations()[0]!.args)).toBe('Always cite the policy.');
    expect(result().target.prompt).toBe('support@v2');
  });

  it('refuses a version that is not registered, running nothing', () => {
    const { run, agent } = project(`prompt: 'support@v9'`);

    const { status, stderr } = run();

    expect(status).toBe(2);
    expect(stderr).toContain('prompt support has no version v9');
    expect(agent.invocations()).toHaveLength(0);
  });

  it('refuses a prompt together with instructions, as there would be two sources of truth', () => {
    const { run, agent } = project(`prompt: 'support@v1', instructions: 'inline'`);

    const { status, stderr } = run();

    expect(status).toBe(2);
    expect(stderr).toContain('either prompt or instructions');
    expect(agent.invocations()).toHaveLength(0);
  });
});
