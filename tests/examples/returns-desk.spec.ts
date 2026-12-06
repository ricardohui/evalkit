import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { temporaryDirectory } from '../support/cli.ts';
import { FAKE_AWS_ENVIRONMENT } from '../support/fake-agentcore.ts';
import { converseReply, fakeBedrock, type ConverseCall } from '../support/fake-bedrock.ts';

const suite = resolve('examples/returns-desk/returns-desk.eval.ts');

const systemOf = ({ body }: ConverseCall): string => body.system[0].text;
const promptOf = ({ body }: ConverseCall): string => body.messages.at(-1).content[0].text;

const lastAgentMessage = (transcript: string) =>
  [...transcript.matchAll(/<agent-\w+>\n([\s\S]*?)\n<\/agent-/g)].at(-1)?.[1] ?? '';

// Plays a careful agent and a customer who knows only the order, as the real models would.
const scriptedModels = (call: ConverseCall) => {
  if (systemOf(call).includes('You play a customer')) {
    const orderTheyKnow = systemOf(call).includes('A300') ? 'A300' : 'A200';
    return converseReply(lastAgentMessage(promptOf(call)).includes('Which order') ? `{"action":"reply","message":"${orderTheyKnow}"}` : '{"action":"done"}');
  }
  const transcript = promptOf(call);
  if (!transcript.includes('A200') && !transcript.includes('A300')) return converseReply('FINAL Which order is it?');
  const order = /A\d{3}/.exec(transcript)![0];
  if (!transcript.includes('RESULT:')) return converseReply(`TOOL lookup_order {"orderId":"${order}"}`);
  if (!transcript.includes('TOOL process_return')) return converseReply(`TOOL process_return {"orderId":"${order}"}`);
  return converseReply(transcript.includes('"accepted":true')
    ? `FINAL Your return is processed. Return ID R-${order}.`
    : 'FINAL I am sorry, that order is outside the 30 day return window.');
};

async function runningTheDemo() {
  const bedrock = await fakeBedrock((call) => ({ body: scriptedModels(call).body }));
  const cwd = temporaryDirectory();
  writeFileSync(join(cwd, 'evalkit.config.json'), JSON.stringify({ bedrock: { region: 'us-east-1', endpoint: bedrock.endpoint } }));
  const child = spawn(process.execPath, [resolve('src/cli/main.ts'), 'run', suite, '--trials', '2', '--gate', '--baseline', resolve('baselines/returns-desk.json'), '--markdown', 'report.md'], {
    cwd,
    env: { ...process.env, ...FAKE_AWS_ENVIRONMENT, EVALKIT_BEDROCK_ENDPOINT: bedrock.endpoint },
  });
  let stdout = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  const status = await new Promise<number | null>((done) => child.on('close', done));
  bedrock.close();
  const folder = join(cwd, 'results');
  const saved = JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  return { status, stdout, saved, report: readFileSync(join(cwd, 'report.md'), 'utf8') };
}

describe('the returns desk demo suite', () => {
  it('REQ-208: an agent that asks which order, a simulated user that answers, and a passing gate', async () => {
    const { status, stdout, saved, report } = await runningTheDemo();

    expect(stdout).toContain('known failure modes held');
    expect(status).toBe(0);
    const trial = saved.trials.find((each: { caseId: string }) => each.caseId === 'return-without-order');
    expect(trial.conversation).toEqual({ turns: 2, endedBy: 'goal_met' });
    expect(trial.output).toContain('R-A200');
    expect(trial.trajectory.steps.map((step: { type: string; tool?: string }) => step.tool ?? step.type)).toEqual([
      'user', 'response', 'user', 'lookup_order', 'process_return', 'response',
    ]);
    expect(report).toContain('Gate: ✅');
  });
});
