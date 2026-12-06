import type { Cart } from './cart.ts';
import { discountFor } from './discounts.ts';
import type { Cents } from './money.ts';

export const FREE_SHIPPING_FROM: Cents = 5_000;
export const SHIPPING: Cents = 599;

export type Receipt = { subtotal: Cents; discount: Cents; shipping: Cents; total: Cents };

export function checkout(basket: Cart, code?: string): Receipt {
  if (basket.lines().length === 0) throw new Error('the cart is empty');
  const subtotal = basket.subtotal();
  const discount = code ? discountFor(code, subtotal) : 0;
  const shipping = subtotal - discount >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
  return { subtotal, discount, shipping, total: subtotal - discount + shipping };
}
