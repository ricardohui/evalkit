import { percentOf, type Cents } from './money.ts';

type Discount = { readonly percent: number; readonly minimumSpend: Cents };

const CODES: Readonly<Record<string, Discount>> = {
  WELCOME10: { percent: 10, minimumSpend: 0 },
  BULK20: { percent: 20, minimumSpend: 10_000 },
};

export function discountFor(code: string, subtotal: Cents): Cents {
  const discount = CODES[code.trim().toUpperCase()];
  if (!discount) throw new Error(`unknown code ${code}`);
  if (subtotal < discount.minimumSpend) throw new Error('spend is too low for this code');
  return percentOf(subtotal, discount.percent);
}
