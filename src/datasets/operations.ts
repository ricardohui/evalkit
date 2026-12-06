import type { Dataset } from '../types.ts';

const DEFAULT_SAMPLE_SEED = 42;

export type DatasetStats = {
  readonly name: string;
  readonly total: number;
  readonly withExpected: number;
  readonly withoutExpected: number;
  readonly tags: Readonly<Record<string, number>>;
};

export const filterByTag = (dataset: Dataset, tag: string): Dataset => ({
  name: `${dataset.name}[${tag}]`,
  cases: dataset.cases.filter((evalCase) => evalCase.tags.includes(tag)),
});

export function sample(dataset: Dataset, size: number, seed = DEFAULT_SAMPLE_SEED): Dataset {
  const random = seededRandom(seed);
  const shuffled = [...dataset.cases];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
  }
  return { name: dataset.name, cases: shuffled.slice(0, Math.max(0, size)) };
}

// mulberry32: Math.random cannot be seeded.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function datasetStats({ name, cases }: Dataset): DatasetStats {
  const tags: Record<string, number> = {};
  for (const tag of cases.flatMap((evalCase) => evalCase.tags)) tags[tag] = (tags[tag] ?? 0) + 1;
  const withExpected = cases.filter((evalCase) => evalCase.expected !== undefined).length;
  return { name, total: cases.length, withExpected, withoutExpected: cases.length - withExpected, tags };
}
