import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bedrockRunner } from '../../src/model-runners/bedrock.ts';
import { claudeHeadless } from '../../src/model-runners/claude-headless.ts';
import { modelRunnerContract } from '../../src/model-runners/contract.ts';
import type { ModelRunner } from '../../src/model-runners/model-runner.ts';
import { converseReply, fakeBedrock } from '../support/fake-bedrock.ts';
import { FAKE_AWS_ENVIRONMENT } from '../support/fake-agentcore.ts';
import { fakeClaude } from '../support/fake-claude.ts';
import { aModelAnswering } from '../support/models.ts';

let server: Awaited<ReturnType<typeof fakeBedrock>>;
beforeAll(async () => {
  for (const [name, value] of Object.entries(FAKE_AWS_ENVIRONMENT)) vi.stubEnv(name, value);
  server = await fakeBedrock(() => converseReply('pong'));
});
afterAll(() => server.close());

const runners: [string, () => ModelRunner][] = [
  ['the in-memory fake', () => aModelAnswering('pong').runner],
  ['claude headless', () => claudeHeadless({ command: fakeClaude({ kind: 'answers', byPrompt: { ping: 'pong' } }).command, timeoutMs: 5000 })],
  ['bedrock', () => bedrockRunner({ region: 'us-east-1', endpoint: server.endpoint, timeoutMs: 5000 })],
];

describe.each(runners)('model runner contract: %s', (_, create) => {
  it.each(modelRunnerContract)('$name', async ({ check }) => {
    expect(await check(create(), { model: 'm', prompt: 'ping' })).toEqual([]);
  });
});
