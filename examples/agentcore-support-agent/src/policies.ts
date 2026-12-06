import { RETURN_WINDOW_DAYS } from './orders';

const POLICIES = [
  `Returns: a delivered item may be returned within ${RETURN_WINDOW_DAYS} days of delivery. The refund goes to the original payment method within 5 business days.`,
  'Warranty: electronics carry a 12 month warranty against manufacturing faults. Accidental damage is not covered.',
  'Shipping: standard shipping takes 3 to 5 business days and is free for orders over 50 dollars, otherwise it costs 6 dollars.',
  'Cancellation: an order can be cancelled free of charge only while it is still processing.',
];

const PASSAGES_RETURNED = 2;

const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[a-z]{3,}/g)?.map((word) => word.replace(/s$/, '')));

export function searchPolicies(query: string): string[] {
  const wanted = wordsOf(query);
  return POLICIES.map((passage) => ({ passage, shared: [...wordsOf(passage)].filter((word) => wanted.has(word)).length }))
    .filter(({ shared }) => shared > 0)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, PASSAGES_RETURNED)
    .map(({ passage }) => passage);
}
