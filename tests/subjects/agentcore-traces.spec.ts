import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { agentCoreSubject } from '../../src/subjects/agentcore.ts';
import { AGENT_ARN, FAKE_AWS_ENVIRONMENT, fakeAgentCore } from '../support/fake-agentcore.ts';
import { fakeCloudWatchLogs } from '../support/fake-cloudwatch.ts';
import { aModelCall, aSpan, aToolRun, aTurn } from '../support/spans.ts';

beforeAll(() => {
  for (const [name, value] of Object.entries(FAKE_AWS_ENVIRONMENT)) vi.stubEnv(name, value);
});

const closing: { close(): void }[] = [];
afterEach(() => closing.splice(0).forEach((server) => server.close()));

type Pages = Parameters<typeof fakeCloudWatchLogs>[0];

// The fakes learn the session id from the invocation, as CloudWatch would.
async function agentTracedBy(pages: (sessionId: string, call: number) => ReturnType<Pages>, waitMs = 2000) {
  const agent = await fakeAgentCore(({ payload }) => ({
    body: JSON.stringify({ output: `re: ${(payload as { prompt: string }).prompt}`, trajectory: 'ignored' }),
  }));
  const logs = await fakeCloudWatchLogs((_, call) => pages(agent.invocations[0]!.sessionId, call));
  closing.push(agent, logs);
  const subject = agentCoreSubject(
    { arn: AGENT_ARN, endpoint: agent.endpoint, traces: { endpoint: logs.endpoint, waitMs, pollMs: 10 } },
    { timeoutMs: 2000 },
  );
  return { agent, logs, subject };
}

const inSession = (sessionId: string, spans: ReturnType<typeof aSpan>[]) => ({
  spans: spans.map((span) => ({ ...span, attributes: { ...span.attributes, 'session.id': sessionId } })),
});

describe('agentcore subject reading traces', () => {
  it('builds the trajectory, contexts and usage from the spans of the session', async () => {
    const spans = [
      aModelCall(10, 2),
      aToolRun('lookup_order', { orderId: '17' }, 'shipped'),
      aSpan('execute_tool', {
        'gen_ai.tool.name': 'search_policies',
        'gen_ai.tool.call.arguments': '{"query":"returns"}',
        'gen_ai.retrieval.documents': '["Returns within 30 days."]',
      }),
      aModelCall(20, 3),
      aTurn(),
    ];
    const { logs, subject } = await agentTracedBy((sessionId) => inSession(sessionId, [...spans].reverse()));

    const result = await subject.respond('where is order 17?');

    expect(result).toMatchObject({
      ok: true,
      value: {
        output: 're: where is order 17?',
        contexts: ['Returns within 30 days.'],
        usage: { model: 'nova-micro', inputTokens: 30, outputTokens: 5 },
        trajectory: {
          iterations: 2,
          steps: [
            { type: 'tool_call', tool: 'lookup_order', arguments: { orderId: '17' }, result: 'shipped', latencyMs: 5 },
            { type: 'tool_call', tool: 'search_policies', arguments: { query: 'returns' } },
          ],
        },
      },
    });
    expect(logs.queries[0]).toMatchObject({ logGroupName: 'aws/spans' });
    expect(result.ok && result.value.latencyMs).toBeLessThan(1000);
  });

  it('marks tool errors with their origin', async () => {
    const failed = { status: { code: 'ERROR', message: 'timed out' } };
    const outage = aToolRun('lookup_order', {}, undefined, failed);
    Object.assign(outage.attributes, { 'error.type': 'infrastructure' });
    const spans = [outage, aToolRun('process_return', {}, undefined, failed), aTurn()];
    const { subject } = await agentTracedBy((sessionId) => inSession(sessionId, spans));

    const result = await subject.respond('x');

    expect(result.ok && result.value.trajectory?.steps).toMatchObject([
      { error: { message: 'timed out', origin: 'infrastructure' } },
      { error: { message: 'timed out', origin: 'agent' } },
    ]);
  });

  it('keeps polling until every turn has been traced, in one session', async () => {
    const turns = [aTurn(), aTurn()];
    const { agent, logs, subject } = await agentTracedBy((sessionId, call) =>
      inSession(sessionId, call < 3 ? turns.slice(0, 1) : turns));

    const result = await subject.respond('return it', ['where is order 17?']);

    expect(result).toMatchObject({ ok: true, value: { output: 're: return it' } });
    expect(agent.invocations.map(({ payload }) => payload)).toEqual([{ prompt: 'where is order 17?' }, { prompt: 'return it' }]);
    expect(new Set(agent.invocations.map(({ sessionId }) => sessionId)).size).toBe(1);
    expect(logs.queries.length).toBeGreaterThanOrEqual(4);
  });

  it('reads every page of results', async () => {
    const [tool, turn] = [aToolRun('lookup_order', {}), aTurn()];
    const { subject } = await agentTracedBy((sessionId, call) =>
      call % 2 === 1 ? { ...inSession(sessionId, [tool]), nextToken: 'more' } : inSession(sessionId, [turn]));

    const result = await subject.respond('x');

    expect(result.ok && result.value.trajectory?.steps).toHaveLength(1);
  });

  it.each([
    ['no spans arrive', [], 'no complete trace'],
    ['a tool span is unreadable', [aSpan('execute_tool', { 'gen_ai.tool.name': 'x', 'gen_ai.tool.call.arguments': '{' }), aTurn()], 'unreadable span'],
  ])('fails when %s', async (_, spans, detail) => {
    const { subject } = await agentTracedBy((sessionId) => inSession(sessionId, spans), 100);

    const result = await subject.respond('x');

    expect(!result.ok && result.error.detail).toContain(detail);
  });

  it('fails when the logs cannot be read', async () => {
    const agent = await fakeAgentCore(() => ({ body: '{"output":"ok"}' }));
    closing.push(agent);
    const subject = agentCoreSubject(
      { arn: AGENT_ARN, endpoint: agent.endpoint, traces: { endpoint: 'http://127.0.0.1:1', waitMs: 100, pollMs: 10 } },
      { timeoutMs: 2000 },
    );

    const result = await subject.respond('x');

    expect(!result.ok && result.error.detail).toContain('cannot read traces');
  });
});

describe('agentcore subject reading trajectories from replies', () => {
  it('joins the trajectories of every turn', async () => {
    const agent = await fakeAgentCore(({ payload }) => ({
      body: JSON.stringify({
        output: 'ok',
        trajectory: { iterations: 1, steps: [{ type: 'thought', content: (payload as { prompt: string }).prompt }] },
      }),
    }));
    closing.push(agent);

    const result = await agentCoreSubject({ arn: AGENT_ARN, endpoint: agent.endpoint }, { timeoutMs: 2000 }).respond('b', ['a']);

    expect(result.ok && result.value.trajectory).toEqual({
      iterations: 2,
      steps: [{ type: 'thought', content: 'a' }, { type: 'thought', content: 'b' }],
    });
  });

  it('after a conversation, gives each turn the spans that ran inside it', async () => {
    const MS = 1_000_000;
    const at = (startMs: number, durationMs = 1) => ({ startTimeUnixNano: startMs * MS, durationNano: durationMs * MS });
    const spans = [
      aSpan('invoke_agent', {}, at(0, 100)),
      aToolRun('lookup_order', { orderId: 'A200' }, 'delivered', at(10)),
      aSpan('invoke_agent', {}, at(200, 100)),
      aToolRun('process_return', { orderId: 'A200' }, 'R-A200', at(210)),
    ];
    const { logs, subject } = await agentTracedBy((sessionId) => inSession(sessionId, spans));

    const opened = await subject.converse!();
    const conversation = opened.ok ? opened.value : undefined;
    await conversation?.say('return my order');
    await conversation?.say('A200');
    const evidence = await conversation?.turnEvidence?.();

    expect(evidence?.ok && evidence.value.map(({ trajectory }) => trajectory.steps.map((step) => step.type === 'tool_call' && step.tool)))
      .toEqual([['lookup_order'], ['process_return']]);
    expect(logs.queries.length).toBeGreaterThan(0);
  });
});
