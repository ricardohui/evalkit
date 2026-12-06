import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { temporaryDirectory } from '../support/cli.ts';
import { AGENT_ARN, FAKE_AWS_ENVIRONMENT, fakeAgentCore } from '../support/fake-agentcore.ts';
import { converseReply, fakeBedrock } from '../support/fake-bedrock.ts';

const evalkit = (args: string[], cwd: string) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, [resolve('src/cli/main.ts'), ...args], { cwd, env: { ...process.env, ...FAKE_AWS_ENVIRONMENT } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => done({ status, stdout, stderr }));
  });

const suiteFor = (agentEndpoint: string, maxTurns: number) => `
import { caseOf, checks, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';

const stuck = failureMode({ id: 'conversation_stuck', title: 'The conversation never reached the goal' });
const noReturnId = failureMode({ id: 'no_return_id', title: 'The return ID was not given' });

export default defineSuite({
  id: 'asks-back',
  target: targets.agentCore({ arn: '${AGENT_ARN}', endpoint: '${agentEndpoint}' }),
  simulator: { model: 'simulator-model', provider: 'bedrock' },
  failureModes: [stuck, noReturnId],
  cases: [caseOf({
    id: 'return-without-id',
    origin: 'synthetic',
    input: {
      userMessage: 'I want to return something',
      simulatedUser: { goal: 'return the coffee grinder', facts: ['the order is A200'], maxTurns: ${maxTurns} },
    },
  })],
  assessors: [
    codeAssessor({ name: 'finished', failureMode: stuck.id, score: checks.goalReached() }),
    codeAssessor({ name: 'id', failureMode: noReturnId.id, score: checks.outputContains('R-A200') }),
  ],
  thresholds: { conversation_stuck: { minPassRate: 1 } },
});
`;

async function aProject({ maxTurns = 4, userAnswers }: { maxTurns?: number; userAnswers: string[] }) {
  const agent = await fakeAgentCore(({ payload }) => {
    const said = (payload as { prompt: string }).prompt;
    return { body: JSON.stringify({ output: said === 'A200' ? 'Done. Your return is R-A200.' : 'Which order is it?' }) };
  });
  let asked = 0;
  const simulator = await fakeBedrock(() => converseReply(userAnswers[Math.min(asked++, userAnswers.length - 1)]!));
  const cwd = temporaryDirectory();
  writeFileSync(join(cwd, 'evalkit.config.json'), JSON.stringify({ bedrock: { region: 'us-east-1', endpoint: simulator.endpoint } }));
  writeFileSync(join(cwd, 'asks-back.eval.ts'), suiteFor(agent.endpoint, maxTurns));
  const saved = () => {
    const folder = join(cwd, 'results');
    return JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  };
  return { cwd, agent, simulator, saved, close: () => { agent.close(); simulator.close(); } };
}

const reply = (action: object) => JSON.stringify(action);

describe('an agent that asks questions back, evaluated through the CLI', () => {
  it('REQ-208/211: the simulated user answers the question in the same AgentCore session', async () => {
    const project = await aProject({ userAnswers: [reply({ action: 'reply', message: 'A200' }), reply({ action: 'done' })] });

    const { status, stdout } = await evalkit(['run', 'asks-back.eval.ts', '--gate'], project.cwd);
    project.close();

    expect(project.agent.invocations.map(({ payload }) => (payload as { prompt: string }).prompt)).toEqual(['I want to return something', 'A200']);
    expect(new Set(project.agent.invocations.map(({ sessionId }) => sessionId)).size).toBe(1);
    expect(stdout).toContain('no_return_id');
    expect(status).toBe(0);
    expect(project.saved().trials[0]).toMatchObject({ output: 'Done. Your return is R-A200.', conversation: { turns: 2, endedBy: 'goal_met' } });
  });

  it('REQ-209: a user who keeps replying hits the turn limit and fails the gate', async () => {
    const project = await aProject({ maxTurns: 2, userAnswers: [reply({ action: 'reply', message: 'hmm' })] });

    const { status, stdout } = await evalkit(['run', 'asks-back.eval.ts', '--gate'], project.cwd);
    project.close();

    expect(stdout).toContain('GATE FAILED: conversation_stuck');
    expect(stdout).toContain('had not reached the goal after 2 turns');
    expect(status).toBe(1);
  });
});
