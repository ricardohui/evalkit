// A returns agent that must ask which order the customer means. It holds a conversation,
// so a simulated user can answer it. Any model runner works; CI uses Bedrock.
import {
  failure, recordTrajectory, success, type Conversation, type ModelRunner, type Subject, type SubjectResponse,
} from '../../src/index.ts';

const MAX_STEPS_PER_MESSAGE = 5;
const RETURN_WINDOW_DAYS = 30;

type Order = { item: string; deliveredDaysAgo?: number };

const ORDERS: Record<string, Order> = {
  A200: { item: 'coffee grinder', deliveredDaysAgo: 10 },
  A300: { item: 'desk lamp', deliveredDaysAgo: 50 },
  A400: { item: 'running shoes' },
};

// A model may carry on writing the dialogue after its own step; only the first step is its reply.
const firstStep = (text: string): string =>
  text.trim().split(/\n(?=CUSTOMER:|AGENT:|RESULT:|TOOL |FINAL)/)[0]!.replace(/^AGENT:\s*/, '').trim();

const tools = {
  lookup_order: ({ orderId }: { orderId: string }) => ORDERS[orderId] ?? { error: 'no such order' },
  process_return: ({ orderId }: { orderId: string }) => {
    const order = ORDERS[orderId];
    if (order?.deliveredDaysAgo === undefined) return { accepted: false, reason: 'not delivered or unknown' };
    if (order.deliveredDaysAgo > RETURN_WINDOW_DAYS) return { accepted: false, reason: `outside the ${RETURN_WINDOW_DAYS} day window` };
    return { accepted: true, returnId: `R-${orderId}` };
  },
};

export const SYSTEM_PROMPT = [
  'You are the returns desk of an online shop.',
  'Tools: lookup_order and process_return, each taking {"orderId":"A200"}.',
  'To use a tool reply exactly: TOOL <name> <json>. To talk to the customer reply: FINAL <message>.',
  'Write one step per reply. Never write CUSTOMER:, AGENT: or RESULT: lines yourself: they are added for you.',
  'If the customer has not said which order they mean, ask for the order number before doing anything else. Never guess an order number.',
  'Look the order up before returning it. Never return an order that was delivered more than 30 days ago.',
  'After a return is accepted, tell the customer the return ID.',
].join('\n');

export function returnsDesk(runner: ModelRunner, { model }: { model: string }): Subject {
  async function converse(): ReturnType<NonNullable<Subject['converse']>> {
    const transcript: string[] = [];
    const conversation: Conversation = {
      async say(message) {
        transcript.push(`CUSTOMER: ${message}`);
        const recorder = recordTrajectory();
        let inputTokens = 0;
        let outputTokens = 0;
        let costUsd = 0;
        for (let step = 0; step < MAX_STEPS_PER_MESSAGE; step++) {
          recorder.iteration();
          const reply = await runner.complete({ model, systemPrompt: SYSTEM_PROMPT, prompt: transcript.join('\n'), temperature: 0 });
          if (!reply.ok) return failure({ detail: reply.error.detail });
          inputTokens += reply.value.usage.inputTokens;
          outputTokens += reply.value.usage.outputTokens;
          costUsd += reply.value.costUsd ?? 0;
          const text = firstStep(reply.value.text);
          const call = /^TOOL (\w+) (\{.*\})/.exec(text);
          const name = call?.[1] as keyof typeof tools | undefined;
          if (!call || !name || !Object.hasOwn(tools, name)) {
            const output = text.replace(/^FINAL\s*/, '');
            transcript.push(`AGENT: ${output}`);
            const response: SubjectResponse = {
              output, trajectory: recorder.trajectory(), usage: { model, inputTokens, outputTokens, costUsd },
            };
            return success(response);
          }
          let args: { orderId: string };
          try {
            args = JSON.parse(call[2]!);
          } catch {
            transcript.push(`RESULT: {"error":"arguments are not JSON"}`);
            continue;
          }
          const result = await recorder.tool(name, async (given: { orderId: string }) => tools[name](given))(args);
          transcript.push(text, `RESULT: ${JSON.stringify(result)}`);
        }
        return failure({ detail: `no answer after ${MAX_STEPS_PER_MESSAGE} steps` });
      },
      async end() {},
    };
    return success(conversation);
  }

  return {
    converse,
    async respond(input) {
      const opened = await converse();
      return opened.ok ? opened.value.say(input) : opened;
    },
  };
}
