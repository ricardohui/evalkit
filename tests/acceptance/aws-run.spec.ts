import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, temporaryDirectory } from '../support/cli.ts';
import { AGENT_ARN, FAKE_AWS_ENVIRONMENT, fakeAgentCore } from '../support/fake-agentcore.ts';
import { converseReply, fakeBedrock } from '../support/fake-bedrock.ts';

const evalkit = (args: string[], cwd: string) =>
  new Promise<{ status: number | null; stdout: string }>((done) => {
    const child = spawn(process.execPath, [resolve('src/cli/main.ts'), ...args], {
      cwd,
      env: { ...process.env, ...FAKE_AWS_ENVIRONMENT },
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.on('close', (status) => done({ status, stdout }));
  });

describe('evalkit run against an AgentCore agent', () => {
  it('REQ-152 REQ-153: invokes the agent per case and scores its tool calls', async () => {
    const server = await fakeAgentCore(({ payload }) => ({
      body: JSON.stringify({
        output: `you asked: ${(payload as { prompt: string }).prompt}`,
        trajectory: { iterations: 2, steps: [{ type: 'tool_call', tool: 'lookup_order', arguments: { id: '1' } }] },
      }),
    }));
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'order 1?', metadata: { expected_tools: ['lookup_order'] } }], directory);
    const agent = join(directory, 'agent.json');
    writeFileSync(agent, JSON.stringify({ arn: AGENT_ARN, endpoint: server.endpoint }));

    const { status, stdout } = await evalkit(['run', dataset, '--agentcore', agent, '--scorer', 'tool_correctness'], directory);
    server.close();

    expect(status).toBe(0);
    expect(stdout).toContain('1/1 passed');
    expect(server.invocations).toHaveLength(1);
  });
});

describe('evalkit run on bedrock', () => {
  it('REQ-013: runs a prompt subject and a judge on bedrock', async () => {
    const verdict = JSON.stringify({
      scores: Object.fromEntries(['Correctness', 'Completeness', 'Clarity', 'Conciseness'].map((name) => [name, { score: 5, reasoning: 'ok' }])),
    });
    const server = await fakeBedrock(({ path }) => converseReply(path.includes('judge') ? verdict : 'Paris'));
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'capital of France?', expected: 'Paris' }], directory);
    writeFileSync(
      join(directory, 'evalkit.config.json'),
      JSON.stringify({ bedrock: { region: 'us-east-1', endpoint: server.endpoint }, judgeProvider: 'bedrock', judgeModel: 'judge.model' }),
    );

    const { status, stdout } = await evalkit(
      ['run', dataset, '--provider', 'bedrock', '--model', 'subject.model', '--scorer', 'exact_match', '--scorer', 'judge'],
      directory,
    );
    server.close();

    expect(status).toBe(0);
    expect(stdout).toContain('1/1 passed');
    expect(server.calls.map((call) => call.path).sort()).toEqual(['/model/judge.model/converse', '/model/subject.model/converse']);
  });
});
