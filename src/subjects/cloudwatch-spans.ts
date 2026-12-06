import { CloudWatchLogsClient, FilterLogEventsCommand } from '@aws-sdk/client-cloudwatch-logs';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import { spanSchema, turnsTracedIn, type Span } from './spans.ts';

export const traceSettingsSchema = z.strictObject({
  logGroup: z.string().min(1).default('aws/spans'),
  endpoint: z.url().optional(),
  waitMs: z.number().positive().default(180_000),
  pollMs: z.number().positive().default(10_000),
});

// Allows for clock differences between this machine and the agent.
const CLOCK_SKEW_MS = 5 * 60_000;

export type SpanSource = (session: { id: string; startedAt: number; turns: number }) => Promise<Result<Span[], string>>;

export function cloudWatchSpans(settings: z.output<typeof traceSettingsSchema>, region: string): SpanSource {
  const { logGroup, endpoint, waitMs, pollMs } = settings;
  const client = new CloudWatchLogsClient({ region, ...(endpoint ? { endpoint } : {}) });

  async function messagesMentioning(text: string, since: number): Promise<string[]> {
    const messages: string[] = [];
    let nextToken: string | undefined;
    do {
      const page = await client.send(
        new FilterLogEventsCommand({
          logGroupName: logGroup,
          filterPattern: JSON.stringify(text),
          startTime: since,
          ...(nextToken ? { nextToken } : {}),
        }),
      );
      messages.push(...(page.events ?? []).map((event) => event.message ?? ''));
      nextToken = page.nextToken;
    } while (nextToken);
    return messages;
  }

  // Spans are exported in batches, so the trace counts as complete once every turn
  // has its invoke_agent span and a further poll finds nothing new.
  return async ({ id, startedAt, turns }) => {
    const deadline = Date.now() + waitMs;
    let previousCount: number | undefined;
    while (true) {
      let messages: string[];
      try {
        messages = await messagesMentioning(id, startedAt - CLOCK_SKEW_MS);
      } catch (error) {
        const { name, message } = error as Error;
        return failure(`cannot read traces from ${logGroup}: ${name}: ${message}`);
      }
      const spans: Span[] = [];
      for (const message of messages) {
        const parsed = parseSpan(message);
        if (!parsed.ok) return parsed;
        if (parsed.value.attributes['session.id'] === id) spans.push(parsed.value);
      }
      if (turnsTracedIn(spans) >= turns) {
        if (spans.length === previousCount) return success(spans);
        previousCount = spans.length;
      }
      if (Date.now() >= deadline) {
        return failure(`no complete trace for session ${id} within ${waitMs} ms (${spans.length} spans found)`);
      }
      await pause(pollMs);
    }
  };
}

function parseSpan(message: string): Result<Span, string> {
  let document: unknown;
  try {
    document = JSON.parse(message);
  } catch {
    return failure(`unreadable span: ${message.slice(0, 100)}`);
  }
  const parsed = spanSchema.safeParse(document);
  return parsed.success ? success(parsed.data) : failure(`unreadable span: ${z.prettifyError(parsed.error)}`);
}
