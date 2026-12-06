export type Cents = number;

export function cents(amount: number): Cents {
  if (!Number.isInteger(amount) || amount < 0) throw new RangeError('an amount is a whole number of cents, 0 or more');
  return amount;
}

export const percentOf = (amount: Cents, percent: number): Cents => Math.round((amount * percent) / 100);

export const formatted = (amount: Cents): string => `$${(amount / 100).toFixed(2)}`;
