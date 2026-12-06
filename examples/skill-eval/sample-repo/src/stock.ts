export function stock(initial: Readonly<Record<string, number>>) {
  const levels = new Map(Object.entries(initial));
  const available = (sku: string): number => levels.get(sku) ?? 0;
  return {
    available,
    reserve(sku: string, quantity: number): void {
      if (quantity > available(sku)) throw new Error(`not enough ${sku}`);
      levels.set(sku, available(sku) - quantity);
    },
    release(sku: string, quantity: number): void {
      levels.set(sku, available(sku) + quantity);
    },
  };
}
