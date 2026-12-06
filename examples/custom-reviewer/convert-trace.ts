// Turns another tool's trace into a review queue. The input format below is an example:
// change `Trace` and `stepsOf` to match your tool; everything after that stays the same.
//
//   node convert-trace.ts <trace.json> <queue.jsonl>
//   evalkit review check <queue.jsonl>
//   evalkit review serve <queue.jsonl> --annotator <you>
import { readFileSync, writeFileSync } from 'node:fs';

type Event =
  | { type: 'user' | 'assistant'; text: string }
  | { type: 'tool'; name: string; args: object; output: string; failed?: boolean };

type Trace = { sessionId: string; model: string; tool: string; events: Event[] };

const [inputPath, queuePath] = process.argv.slice(2);
if (!inputPath || !queuePath) {
  console.error('usage: convert-trace.ts <trace.json> <queue.jsonl>');
  process.exit(2);
}

function stepsOf(events: Event[]): object[] {
  let calls = 0;
  return events.flatMap((event): object[] => {
    if (event.type !== 'tool') return [{ kind: 'message', role: event.type, content: event.text }];
    const id = `t${++calls}`;
    return [
      { kind: 'tool_call', name: event.name, input: event.args, id },
      { kind: 'tool_result', name: event.name, output: event.output, isError: event.failed ?? false, id },
    ];
  });
}

const trace: Trace = JSON.parse(readFileSync(inputPath, 'utf8'));
const lastReply = trace.events.findLast((event) => event.type === 'assistant');

const item = {
  schema: 'evalkit.review-item/v1',
  itemId: `${trace.sessionId}/1`,
  queueId: trace.sessionId,
  task: 'open_coding',
  reason: 'random',
  blind: true,
  record: {
    recordId: trace.sessionId,
    caseId: trace.sessionId,
    output: lastReply?.type === 'assistant' ? lastReply.text : '',
    steps: stepsOf(trace.events),
    artifacts: {},
    meta: { model: trace.model, harness: trace.tool, target: trace.tool, versions: {}, trial: 1, latencyMs: 0, turns: trace.events.length, hitTurnCap: false },
  },
};

writeFileSync(queuePath, `${JSON.stringify(item)}\n`);
