import { failure, recordTrajectory, success, type ModelRunner, type Subject } from '../../src/index.ts';

const MAX_TURNS = 6;

const ORDERS: Record<string, { status: string; total: number; returnable: boolean }> = Object.fromEntries(
  Array.from({ length: 20 }, (_, index) => [
    `A${100 + index}`,
    { status: ['shipped', 'processing', 'delivered', 'delayed'][index % 4]!, total: 20 + index, returnable: index % 4 === 2 },
  ]),
);

const tools = {
  lookup_order: ({ orderId }: { orderId: string }) => ORDERS[orderId] ?? { status: 'not found' },
  process_return: ({ orderId }: { orderId: string }) =>
    ORDERS[orderId]?.returnable ? { accepted: true } : { accepted: false },
  check_billing: ({ orderId }: { orderId: string }) => ({ charged: ORDERS[orderId]?.total ?? 0, refunds: 0 }),
};

// The model asks for a tool with "TOOL <name> <json>" and answers with "FINAL <text>".
export function supportAgent(runner: ModelRunner, { model, systemPrompt }: { model: string; systemPrompt: string }): Subject {
  return {
    async respond(input) {
      const recorder = recordTrajectory();
      const transcript = [`CUSTOMER: ${input}`];
      for (let turn = 0; turn < MAX_TURNS; turn++) {
        recorder.iteration();
        const reply = await runner.complete({ model, systemPrompt, prompt: transcript.join('\n') });
        if (!reply.ok) return failure({ detail: reply.error.detail });
        const call = /^TOOL (\w+) (\{.*\})/.exec(reply.value.text.trim());
        const name = call?.[1] as keyof typeof tools | undefined;
        if (!call || !name || !Object.hasOwn(tools, name)) {
          return success({ output: reply.value.text.replace(/^FINAL\s*/, ''), trajectory: recorder.trajectory() });
        }
        let args: { orderId: string };
        try {
          args = JSON.parse(call[2]!);
        } catch {
          return success({ output: reply.value.text, trajectory: recorder.trajectory() });
        }
        const result = await recorder.tool(name, async (given: { orderId: string }) => tools[name](given))(args);
        transcript.push(reply.value.text, `RESULT: ${JSON.stringify(result)}`);
      }
      return success({ output: 'I could not finish that request.', trajectory: recorder.trajectory() });
    },
  };
}
