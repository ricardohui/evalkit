export type Interval = { readonly low: number; readonly high: number };

type Draw = <Item>(items: readonly Item[]) => Item[];

const RESAMPLES = 2000;
const TAIL = 0.025;
const SEED = 20261204;

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

// 95% percentile interval. A null estimate discards that resample.
export function resampledInterval(estimate: (draw: Draw) => number | null): Interval {
  const random = seeded(SEED);
  const draw: Draw = (items) => items.map(() => items[Math.floor(random() * items.length)]!);
  const estimates = Array.from({ length: RESAMPLES }, () => estimate(draw))
    .filter((each) => each !== null)
    .sort((a, b) => a - b);
  if (estimates.length === 0) return { low: 0, high: 1 };
  return {
    low: estimates[Math.floor(TAIL * estimates.length)]!,
    high: estimates[Math.ceil((1 - TAIL) * estimates.length) - 1]!,
  };
}
