import { binaryScore, scorer, type Scorer } from './base.ts';

const DEFAULT_MAX_LENGTH = 10_000;

export type LengthUnit = 'chars' | 'words' | 'lines';

const measures: Record<LengthUnit, (text: string) => number> = {
  chars: (text) => [...text].length,
  words: (text) => text.split(/\s+/).filter(Boolean).length,
  lines: (text) => (text === '' ? 0 : text.split('\n').length),
};

export function lengthRange({ min = 0, max = DEFAULT_MAX_LENGTH, unit = 'chars' as LengthUnit } = {}): Scorer {
  return scorer('length_range', ({ output }) => {
    const length = measures[unit](output);
    return binaryScore(length >= min && length <= max, `${length} ${unit}, allowed ${min}-${max}`);
  }, { min, max, unit });
}

export function noForbiddenContent(forbidden: readonly string[]): Scorer {
  return scorer('no_forbidden_content', ({ output }) => {
    const found = forbidden.filter((item) => output.toLowerCase().includes(item.toLowerCase()));
    return binaryScore(found.length === 0, found.length === 0 ? 'clean' : `found: ${found.join(', ')}`);
  }, { forbidden });
}

export function containsAny(items: readonly string[]): Scorer {
  return scorer('contains_any', ({ output }) => {
    const found = items.find((item) => output.toLowerCase().includes(item.toLowerCase()));
    return binaryScore(found !== undefined, found === undefined ? 'none of the items found' : `found "${found}"`);
  }, { items });
}
