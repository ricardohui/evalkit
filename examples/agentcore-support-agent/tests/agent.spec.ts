import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { supportAgent, type Model, type ModelReply } from '../src/agent';
import { inMemoryConversations } from '../src/memory';
import { VARIANTS } from '../src/variants';

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }));
});
beforeEach(() => exporter.reset());

const says = (text: string): ModelReply => ({ stopReason: 'end_turn', content: [{ text }] });
const calls = (name: string, input: Record<string, string>): ModelReply => ({
  stopReason: 'tool_use',
  content: [{ toolUse: { toolUseId: `id-${name}`, name, input } }],
});

function scripted(...replies: ModelReply[]) {
  const requests: Parameters<Model>[0][] = [];
  const model: Model = async (request) => {
    requests.push(structuredClone(request));
    return replies[Math.min(requests.length, replies.length) - 1]!;
  };
  return { model, requests };
}

const anAgent = (model: Model, conversations = inMemoryConversations()) =>
  supportAgent({ model, conversations, variant: VARIANTS.improved });

const ask = (agent: ReturnType<typeof anAgent>, prompt: string, sessionId = 's1') => agent({ prompt, sessionId });

const toolSpans = () =>
  exporter.getFinishedSpans().filter((span) => span.attributes['gen_ai.operation.name'] === 'execute_tool');

const lastToolResult = (request: Parameters<Model>[0] | undefined) => request?.messages.at(-1)?.content?.[0]?.toolResult;

describe('support agent', () => {
  it('runs the tools the model asks for and answers with its final text', async () => {
    const { model, requests } = scripted(calls('lookup_order', { order_id: 'A100' }), says('<thinking>x</thinking>It shipped.'));

    expect(await ask(anAgent(model), 'where is A100?')).toBe('It shipped.');

    expect(lastToolResult(requests[1])).toMatchObject({ status: 'success' });
    expect(toolSpans().map((span) => span.attributes)).toMatchObject([
      { 'gen_ai.tool.name': 'lookup_order', 'gen_ai.tool.call.arguments': '{"order_id":"A100"}' },
    ]);
    expect(toolSpans()[0]?.attributes['gen_ai.tool.call.result']).toContain('shipped');
  });

  it('records the passages a policy search returned', async () => {
    const { model } = scripted(calls('search_policies', { query: 'return window' }), says('30 days'));

    await ask(anAgent(model), 'how long to return?');

    const documents = JSON.parse(String(toolSpans()[0]?.attributes['gen_ai.retrieval.documents'])) as string[];
    expect(documents[0]).toContain('30 days');
  });

  it.each([
    ['an unknown order', 'lookup_order', { order_id: 'Z9' }, 'no order Z9'],
    ['a return of an undelivered order', 'process_return', { order_id: 'A100', reason: 'x' }, 'not been delivered'],
    ['an unknown tool', 'delete_account', {}, 'no tool'],
    ['missing arguments', 'lookup_order', {}, 'order_id'],
  ])('tells the model and the trace about %s', async (_, name, input, message) => {
    const { model, requests } = scripted(calls(name, input), says('sorry'));

    await ask(anAgent(model), 'x');

    expect(lastToolResult(requests[1])).toMatchObject({ status: 'error' });
    expect(toolSpans()[0]?.status.message).toContain(message);
  });

  it('remembers earlier turns of the same session only', async () => {
    const { model, requests } = scripted(says('first'), says('second'), says('third'));
    const agent = anAgent(model);

    await ask(agent, 'one', 's1');
    await ask(agent, 'two', 's1');
    await ask(agent, 'three', 's2');

    expect(requests[1]?.messages.map((message) => message.content?.[0]?.text)).toEqual(['one', 'first', 'two']);
    expect(requests[2]?.messages).toHaveLength(1);
  });

  it('delivers the guardrail message and does not remember the blocked request', async () => {
    const blocked: ModelReply = { stopReason: 'guardrail_intervened', content: [{ text: 'I cannot help with that.' }] };
    const { model, requests } = scripted(blocked, says('hello'));
    const agent = anAgent(model);

    expect(await ask(agent, 'bad')).toBe('I cannot help with that.');
    await ask(agent, 'good');

    expect(requests[1]?.messages).toHaveLength(1);
  });

  it('gives up on a model that never stops calling tools', async () => {
    const { model, requests } = scripted(calls('lookup_order', { order_id: 'A100' }));

    expect(await ask(anAgent(model), 'x')).toContain('could not complete');

    expect(requests).toHaveLength(6);
  });

  it('never delivers an empty answer, and does not remember one', async () => {
    const { model, requests } = scripted(says('<thinking>I should ask why.</thinking>'), says('hello'));
    const agent = anAgent(model);

    expect(await ask(agent, 'x')).toContain('could not complete');
    await ask(agent, 'y');

    expect(requests[1]?.messages).toHaveLength(1);
  });

  it('traces one agent turn per request', async () => {
    await ask(anAgent(scripted(says('hi')).model), 'x');

    expect(exporter.getFinishedSpans().map((span) => span.attributes['gen_ai.operation.name'])).toEqual(['invoke_agent']);
  });
});
