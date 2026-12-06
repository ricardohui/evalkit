import { describe, expect, it } from 'vitest';
import { returnsDesk, SYSTEM_PROMPT } from '../../examples/returns-desk/agent.ts';
import { aModelAnswering } from '../support/models.ts';

describe('the returns desk agent', () => {
  it('takes only its own next step when the model carries on writing the dialogue', async () => {
    const babbling = 'FINAL Which order is it?\nCUSTOMER: A200\nTOOL lookup_order {"orderId":"A200"}\nAGENT: Done.';
    const { runner } = aModelAnswering(babbling);

    const reply = await returnsDesk(runner, { model: 'm' }).respond('I want to return something');

    expect(reply).toMatchObject({ ok: true, value: { output: 'Which order is it?' } });
    expect(reply.ok && reply.value.trajectory?.steps).toEqual([]);
  });

  it('runs only the tool the model asked for, not the ones it imagined after it', async () => {
    const { runner } = aModelAnswering(
      'TOOL lookup_order {"orderId":"A200"}\nRESULT: {"item":"made up"}\nFINAL ok',
      'FINAL Found it.',
    );

    const reply = await returnsDesk(runner, { model: 'm' }).respond('return A200');

    expect(reply.ok && reply.value.trajectory?.steps).toMatchObject([{ tool: 'lookup_order', result: '{"item":"coffee grinder","deliveredDaysAgo":10}' }]);
    expect(reply).toMatchObject({ ok: true, value: { output: 'Found it.' } });
  });

  it('tells the model to write one step at a time and never to guess an order number', () => {
    expect(SYSTEM_PROMPT).toContain('one step');
    expect(SYSTEM_PROMPT).toContain('Never guess an order number');
  });
});
