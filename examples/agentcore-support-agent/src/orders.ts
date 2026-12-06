// Simulated data. The return rules live here so a wrong call fails whatever the model believes.
type Order = {
  readonly id: string;
  readonly item: string;
  readonly total: number;
  readonly status: 'processing' | 'shipped' | 'delivered';
  readonly deliveredDaysAgo?: number;
};

const ORDERS: readonly Order[] = [
  { id: 'A100', item: 'wireless headphones', total: 89, status: 'shipped' },
  { id: 'A200', item: 'coffee grinder', total: 45, status: 'delivered', deliveredDaysAgo: 10 },
  { id: 'A300', item: 'desk lamp', total: 30, status: 'delivered', deliveredDaysAgo: 50 },
  { id: 'A400', item: 'running shoes', total: 120, status: 'processing' },
];

export const RETURN_WINDOW_DAYS = 30;

export function lookupOrder(orderId: string): Order {
  const order = ORDERS.find(({ id }) => id === orderId.trim().toUpperCase());
  if (!order) throw new Error(`there is no order ${orderId}`);
  return order;
}

export function processReturn(orderId: string, reason: string) {
  const { id, total, deliveredDaysAgo } = lookupOrder(orderId);
  if (deliveredDaysAgo === undefined) throw new Error(`order ${id} has not been delivered, so it cannot be returned`);
  if (deliveredDaysAgo > RETURN_WINDOW_DAYS) {
    throw new Error(`order ${id} was delivered ${deliveredDaysAgo} days ago, outside the ${RETURN_WINDOW_DAYS} day window`);
  }
  return { returnId: `R-${id}`, orderId: id, refund: total, reason };
}
