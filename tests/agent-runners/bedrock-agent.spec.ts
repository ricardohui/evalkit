import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bedrockAgent } from '../../src/agent-runners/bedrock-agent.ts';
import { fakeBedrock, type ConverseCall } from '../support/fake-bedrock.ts';
import { temporaryDirectory } from '../support/cli.ts';
import { FAKE_AWS_ENVIRONMENT } from '../support/fake-agentcore.ts';

const MODEL = 'us.amazon.nova-lite-v1:0';
const PRICES = { [MODEL]: { inputPerMillion: 1_000_000, outputPerMillion: 2_000_000 } };

const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 };
const says = (text: string) => ({ body: { output: { message: { role: 'assistant', content: [{ text }] } }, stopReason: 'end_turn', usage } });
const callsTool = (name: string, input: object, id = `tool-${name}`, text?: string) => ({
  body: {
    output: { message: { role: 'assistant', content: [...(text ? [{ text }] : []), { toolUse: { toolUseId: id, name, input } }] } },
    stopReason: 'tool_use',
    usage,
  },
});

const open: Array<{ close(): void }> = [];
beforeEach(() => Object.entries(FAKE_AWS_ENVIRONMENT).forEach(([name, value]) => vi.stubEnv(name, value)));
afterEach(() => {
  vi.unstubAllEnvs();
  open.splice(0).forEach((fake) => fake.close());
});

async function anAgent(script: (call: ConverseCall, turn: number) => { body: object }, extra: Partial<Parameters<typeof bedrockAgent>[0]> = {}) {
  let turn = 0;
  const fake = await fakeBedrock((call) => script(call, turn++));
  open.push(fake);
  const runner = bedrockAgent({ endpoint: fake.endpoint, region: 'us-east-1', timeoutMs: 5000, maxBudgetUsd: 1000, prices: PRICES, ...extra });
  return { fake, runner };
}

const folderWith = (files: Record<string, string>) => {
  const folder = temporaryDirectory();
  for (const [path, content] of Object.entries(files)) writeFileSync(join(folder, path), content);
  return folder;
};

describe('REQ-217: a Bedrock agent working in a folder', () => {
  it('reads a file when asked to, answers from it, and records what it did', async () => {
    const { runner } = await anAgent((_call, turn) =>
      turn === 0 ? callsTool('Read', { path: 'notes.txt' }, 't1', 'Let me look.') : says('The note says hello.'));

    const reply = await runner.run({ prompt: 'What is in notes.txt?', folder: folderWith({ 'notes.txt': 'hello' }), model: MODEL });

    expect(reply).toMatchObject({
      ok: true,
      value: {
        output: 'The note says hello.',
        trajectory: {
          iterations: 2,
          steps: [
            { type: 'response', content: 'Let me look.' },
            { type: 'tool_call', tool: 'Read', arguments: { path: 'notes.txt' }, result: '1\thello' },
            { type: 'response', content: 'The note says hello.' },
          ],
        },
      },
    });
  });

  it('shows the model its results, so the next request carries the tool result', async () => {
    const { runner, fake } = await anAgent((_call, turn) => (turn === 0 ? callsTool('Read', { path: 'notes.txt' }, 't1') : says('done')));

    await runner.run({ prompt: 'go', folder: folderWith({ 'notes.txt': 'hello' }), model: MODEL });

    const second = fake.calls[1]!.body;
    expect(second.messages.at(-1)).toEqual({ role: 'user', content: [{ toolResult: { toolUseId: 't1', content: [{ text: '1\thello' }], status: 'success' } }] });
    expect(second.toolConfig.tools.map((entry: any) => entry.toolSpec.name)).toEqual(['Read', 'Write', 'Edit', 'Glob', 'Grep']);
  });

  it('can write files, and tells the model when a tool refuses', async () => {
    const folder = folderWith({});
    const { runner } = await anAgent((_call, turn) => [
      callsTool('Write', { path: 'out.txt', content: 'made' }, 't1'),
      callsTool('Read', { path: '../elsewhere' }, 't2'),
      says('finished'),
    ][turn]!);

    const reply = await runner.run({ prompt: 'go', folder, model: MODEL });

    expect(readFileSync(join(folder, 'out.txt'), 'utf8')).toBe('made');
    expect(reply.ok && reply.value.trajectory.steps[1]).toMatchObject({ tool: 'Read', error: { origin: 'agent', message: expect.stringContaining('outside') } });
  });

  it('adds up tokens and prices them, naming the model', async () => {
    const { runner } = await anAgent((_call, turn) => (turn === 0 ? callsTool('Glob', { pattern: '*' }) : says('ok')));

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply.ok && reply.value.usage).toEqual({ model: MODEL, inputTokens: 20, outputTokens: 10, costUsd: 20 + 20 });
  });

  it('gives a coding agent\'s base prompt, then the instructions, as the system prompt, and the prompt as the first message', async () => {
    const { runner, fake } = await anAgent(() => says('ok'));

    await runner.run({ prompt: 'hello there', folder: folderWith({}), model: MODEL, instructions: 'You are the returns desk.' });

    expect(fake.calls[0]!.path).toContain(encodeURIComponent(MODEL).replace(/%3A/g, ':'));
    const [system] = fake.calls[0]!.body.system;
    expect(system.text).toContain('Look at the project with Glob, Grep and Read before you write or change anything');
    expect(system.text.endsWith('You are the returns desk.')).toBe(true);
    expect(fake.calls[0]!.body.messages).toEqual([{ role: 'user', content: [{ text: 'hello there' }] }]);
  });

  describe('with a skill', () => {
    const aSkill = () => {
      const folder = temporaryDirectory();
      const skill = join(folder, 'unit-test');
      mkdirSync(skill);
      writeFileSync(join(skill, 'SKILL.md'), '---\nname: unit-test\ndescription: Write unit tests. Use when asked for tests.\n---\n\n# House rules\n\n- Start test names with should.\n');
      return skill;
    };
    const skillTool = (call: ConverseCall) => call.body.toolConfig.tools.map((entry: any) => entry.toolSpec).find((spec: any) => spec.name === 'Skill');

    it('offers a Skill tool that names the skill and says when to use it', async () => {
      const { runner, fake } = await anAgent(() => says('ok'));

      await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL, skill: aSkill() });

      expect(skillTool(fake.calls[0]!).description).toContain('unit-test: Write unit tests. Use when asked for tests.');
    });

    it('returns the skill instructions when the model loads it, and reports that it loaded', async () => {
      const { runner, fake } = await anAgent((_call, turn) => (turn === 0 ? callsTool('Skill', { skill: 'unit-test' }, 't1') : says('ok')));

      const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL, skill: aSkill() });

      const loaded = fake.calls[1]!.body.messages.at(-1).content[0].toolResult;
      expect(loaded.content[0].text).toContain('Start test names with should.');
      expect(loaded.content[0].text).not.toContain('description:');
      expect(reply.ok && reply.value.skillLoaded).toBe(true);
    });

    it('reports that the skill did not load when the model never asked for it', async () => {
      const { runner } = await anAgent(() => says('I will just answer.'));

      const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL, skill: aSkill() });

      expect(reply.ok && reply.value.skillLoaded).toBe(false);
    });

    it('says which skills exist when the model asks for one that does not', async () => {
      const { runner } = await anAgent((_call, turn) => (turn === 0 ? callsTool('Skill', { skill: 'deploy' }, 't1') : says('ok')));

      const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL, skill: aSkill() });

      expect(reply.ok && reply.value.trajectory.steps[0]).toMatchObject({ error: { message: expect.stringContaining('unit-test') } });
      expect(reply.ok && reply.value.skillLoaded).toBe(false);
    });

    it('has no Skill tool, and no skillLoaded answer, when there is no skill', async () => {
      const { runner, fake } = await anAgent(() => says('ok'));

      const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

      expect(skillTool(fake.calls[0]!)).toBeUndefined();
      expect(reply.ok && 'skillLoaded' in reply.value).toBe(false);
    });
  });

  it('remembers earlier turns of a session, so a conversation continues', async () => {
    const { runner, fake } = await anAgent((_call, turn) => says(`reply ${turn + 1}`));
    const folder = folderWith({});

    await runner.run({ prompt: 'first', folder, model: MODEL, session: { id: 's1', continuing: false } });
    await runner.run({ prompt: 'second', folder, model: MODEL, session: { id: 's1', continuing: true } });
    await runner.run({ prompt: 'unrelated', folder, model: MODEL, session: { id: 's2', continuing: false } });

    const texts = (call: ConverseCall) => call.body.messages.map((message: any) => message.content[0].text);
    expect(texts(fake.calls[1]!)).toEqual(['first', 'reply 1', 'second']);
    expect(texts(fake.calls[2]!)).toEqual(['unrelated']);
  });

  it('stops a model that keeps calling tools instead of answering', async () => {
    const { runner, fake } = await anAgent(() => callsTool('Glob', { pattern: '*' }));

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply).toEqual({ ok: false, error: { detail: 'no answer after 25 model calls' } });
    expect(fake.calls).toHaveLength(25);
  });

  it('stops when the run has cost more than its budget', async () => {
    const { runner, fake } = await anAgent(() => callsTool('Glob', { pattern: '*' }), { maxBudgetUsd: 50 });

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply).toEqual({ ok: false, error: { detail: 'over the budget of $50' } });
    expect(fake.calls).toHaveLength(3);
  });

  it('tries again when Bedrock throttles, and gives up after three attempts', async () => {
    const throttled = { status: 429, errorType: 'ThrottlingException', body: { message: 'slow down' } };
    const eventually = await anAgent((_call, turn) => (turn < 2 ? throttled : says('ok')), { retryDelayMs: 1 });
    const never = await anAgent(() => throttled, { retryDelayMs: 1 });

    expect(await eventually.runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL })).toMatchObject({ ok: true, value: { output: 'ok' } });
    expect(await never.runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL })).toMatchObject({ ok: false, error: { detail: expect.stringContaining('ThrottlingException') } });
    expect(never.fake.calls).toHaveLength(3);
  });

  it('reports a refused request without retrying it', async () => {
    const { runner, fake } = await anAgent(() => ({ status: 403, errorType: 'AccessDeniedException', body: { message: 'not allowed' } }));

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply).toMatchObject({ ok: false, error: { detail: expect.stringContaining('AccessDeniedException') } });
    expect(fake.calls).toHaveLength(1);
  });

  it('gives up when nothing comes back in time', async () => {
    const { runner } = await anAgent(() => 'never' as never, { timeoutMs: 100 });

    expect(await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL })).toEqual({ ok: false, error: { detail: 'no reply within 100 ms' } });
  });

  it('has no shell', async () => {
    const { runner } = await anAgent(() => says('ok'));

    expect(await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL, shell: 'sandboxed' })).toMatchObject({ ok: false, error: { detail: expect.stringContaining('no shell') } });
  });

  it('asks Nova for greedy decoding, which its tool use needs, and leaves other models alone', async () => {
    const { runner, fake } = await anAgent(() => says('ok'));

    await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });
    await runner.run({ prompt: 'go', folder: folderWith({}), model: 'us.other.model-v1:0' });

    expect(fake.calls[0]!.body.inferenceConfig).toMatchObject({ temperature: 0, topP: 1 });
    expect(fake.calls[0]!.body.additionalModelRequestFields).toEqual({ inferenceConfig: { topK: 1 } });
    expect(fake.calls[1]!.body.inferenceConfig.temperature).toBeUndefined();
    expect(fake.calls[1]!.body.additionalModelRequestFields).toBeUndefined();
  });

  it('records <thinking> as a thought, and leaves it out of the answer', async () => {
    const { runner } = await anAgent(() => says('<thinking>The user wants the path.</thinking>\n\nIt is src/discounts.ts.'));

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply).toMatchObject({
      ok: true,
      value: {
        output: 'It is src/discounts.ts.',
        trajectory: { steps: [{ type: 'thought', content: 'The user wants the path.' }, { type: 'response', content: 'It is src/discounts.ts.' }] },
      },
    });
  });

  it('counts a model that stops after only thinking as an agent that did not answer, not as an error', async () => {
    const { runner } = await anAgent(() => says('<thinking>I will search for it.</thinking>\n'));

    const reply = await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL });

    expect(reply).toMatchObject({ ok: true, value: { output: '', trajectory: { steps: [{ type: 'thought' }] } } });
  });

  it('tries again when the model produced an invalid tool call, as a fresh sample usually works', async () => {
    const invalid = { status: 400, errorType: 'ModelErrorException', body: { message: 'Model produced invalid sequence as part of ToolUse.' } };
    const { runner } = await anAgent((_call, turn) => (turn === 0 ? invalid : says('ok')), { retryDelayMs: 1 });

    expect(await runner.run({ prompt: 'go', folder: folderWith({}), model: MODEL })).toMatchObject({ ok: true, value: { output: 'ok' } });
  });
});
