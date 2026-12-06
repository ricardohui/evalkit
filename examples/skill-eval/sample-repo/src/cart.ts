import { cents, type Cents } from './money.ts';

export type Line = { readonly sku: string; readonly unitPrice: Cents; readonly quantity: number };

export function cart() {
  const lines = new Map<string, Line>();
  return {
    add(sku: string, unitPrice: number, quantity = 1): void {
      if (!Number.isInteger(quantity) || quantity < 1) throw new RangeError('quantity must be 1 or more');
      const before = lines.get(sku)?.quantity ?? 0;
      lines.set(sku, { sku, unitPrice: cents(unitPrice), quantity: before + quantity });
    },
    remove(sku: string): void {
      if (!lines.delete(sku)) throw new Error(`${sku} is not in the cart`);
    },
    lines: (): Line[] => [...lines.values()],
    subtotal: (): Cents => [...lines.values()].reduce((sum, line) => sum + line.unitPrice * line.quantity, 0),
  };
}

export type Cart = ReturnType<typeof cart>;
