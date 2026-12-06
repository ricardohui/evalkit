import { describe, expect, it } from 'vitest';
import { evidenceByTurn, type Span } from '../../src/subjects/spans.ts';
import { aModelCall, aSpan, aToolRun } from '../support/spans.ts';

const MS = 1_000_000;
const within = (startMs: number, durationMs = 1) => ({ startTimeUnixNano: startMs * MS, durationNano: durationMs * MS });
const aTurnLasting = (startMs: number, durationMs: number) => aSpan('invoke_agent', {}, within(startMs, durationMs));
const asSpans = (spans: object[]) => spans as unknown as Span[];

describe('splitting a session trace into turns', () => {
  it('gives each turn the tool calls and model calls that ran inside it', () => {
    const spans = asSpans([
      aTurnLasting(0, 100),
      aModelCall(10, 2),
      aToolRun('lookup_order', { orderId: 'A200' }, 'delivered', within(10)),
      aTurnLasting(200, 100),
      aToolRun('process_return', { orderId: 'A200' }, 'R-A200', within(210)),
    ]);
    Object.assign(spans[1]!, within(5));

    const turns = evidenceByTurn(spans);

    expect(turns.ok && turns.value.map(({ trajectory }) => trajectory.steps.map((step) => step.type === 'tool_call' && step.tool))).toEqual([
      ['lookup_order'],
      ['process_return'],
    ]);
    expect(turns.ok && turns.value[0]!.usage).toMatchObject({ inputTokens: 10, outputTokens: 2 });
  });

  it('puts the turns in the order they started, whatever order the spans arrived in', () => {
    const spans = asSpans([
      aToolRun('second', {}, undefined, within(210)),
      aTurnLasting(200, 100),
      aToolRun('first', {}, undefined, within(10)),
      aTurnLasting(0, 100),
    ]);

    const turns = evidenceByTurn(spans);

    expect(turns.ok && turns.value.map(({ trajectory }) => trajectory.steps.map((step) => step.type === 'tool_call' && step.tool))).toEqual([
      ['first'],
      ['second'],
    ]);
  });

  it('fails when a span belongs to no turn', () => {
    const spans = asSpans([aTurnLasting(0, 100), aToolRun('stray', {}, undefined, within(500))]);

    expect(evidenceByTurn(spans)).toMatchObject({ ok: false, error: expect.stringContaining('belongs to no turn') });
  });
});
