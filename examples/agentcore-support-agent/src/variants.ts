// Two versions of the same agent, to show a gate comparing them. Only the wording differs.
import type { ToolName } from './tools';

export type Variant = {
  readonly systemPrompt: string;
  readonly toolDescriptions: Record<ToolName, string>;
};

export const VARIANTS = {
  weak: {
    systemPrompt: 'You are a helpful shop assistant. Answer quickly.',
    toolDescriptions: {
      lookup_order: 'Order information.',
      process_return: 'Returns.',
      search_policies: 'Search.',
    },
  },
  improved: {
    systemPrompt: [
      'You are the support agent of an online shop.',
      'Look up an order before saying anything about it, and before returning it.',
      'Process a return only when the customer asks for one and the order was delivered within the return window.',
      'For questions about returns, warranty, shipping or cancellation, search the policies and answer only from what they say.',
      'If a tool fails, explain why in plain words. Never invent orders, amounts or policies.',
      'Decline requests that are not about this shop.',
    ].join(' '),
    toolDescriptions: {
      lookup_order: 'Get the item, total, status and delivery date of one order by its id, such as A100.',
      process_return: 'Start a return and refund for a delivered order. Changes the order, so use only on request.',
      search_policies: 'Search the shop policies on returns, warranty, shipping and cancellation.',
    },
  },
} satisfies Record<string, Variant>;
