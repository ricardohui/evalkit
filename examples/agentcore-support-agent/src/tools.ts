import { z } from 'zod';
import { lookupOrder, processReturn } from './orders';
import { searchPolicies } from './policies';
import type { ToolOutcome } from './tracing';

const text = z.string().min(1);

const TOOLS = {
  lookup_order: {
    input: z.object({ order_id: text }),
    run: ({ order_id }: { order_id: string }) => ({ result: JSON.stringify(lookupOrder(order_id)) }),
  },
  process_return: {
    input: z.object({ order_id: text, reason: text }),
    run: ({ order_id, reason }: { order_id: string; reason: string }) => ({
      result: JSON.stringify(processReturn(order_id, reason)),
    }),
  },
  search_policies: {
    input: z.object({ query: text }),
    run: ({ query }: { query: string }) => {
      const documents = searchPolicies(query);
      return { result: documents.join('\n') || 'no matching policy', documents };
    },
  },
};

export type ToolName = keyof typeof TOOLS;

export function runTool(name: string, input: unknown): ToolOutcome {
  if (!Object.hasOwn(TOOLS, name)) return { ok: false, message: `there is no tool ${name}` };
  const tool = TOOLS[name as ToolName];
  const parsed = tool.input.safeParse(input);
  if (!parsed.success) return { ok: false, message: z.prettifyError(parsed.error) };
  try {
    return { ok: true, ...tool.run(parsed.data as never) };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}
