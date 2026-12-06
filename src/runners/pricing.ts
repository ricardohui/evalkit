import type { Usage } from '../types.ts';

export type PriceTable = Readonly<Record<string, { readonly inputPerMillion: number; readonly outputPerMillion: number }>>;

const MILLION = 1_000_000;

export function priced(usage: Usage, prices: PriceTable): Usage {
  if (usage.costUsd !== undefined || usage.model === undefined || !Object.hasOwn(prices, usage.model)) return usage;
  const { inputPerMillion, outputPerMillion } = prices[usage.model]!;
  return { ...usage, costUsd: (usage.inputTokens * inputPerMillion + usage.outputTokens * outputPerMillion) / MILLION };
}

export const knownCost = (calls: readonly Usage[]): number => calls.reduce((sum, call) => sum + (call.costUsd ?? 0), 0);
