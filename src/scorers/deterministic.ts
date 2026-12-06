import { failure, success, type Result } from '../result.ts';
import { binaryScore, scorer, type Scorer } from './base.ts';

const LEVENSHTEIN_PASS_SIMILARITY = 0.8;
const FACTS_KEY = 'required_facts';

const folded = (caseSensitive: boolean) => (text: string) => (caseSensitive ? text : text.toLowerCase());

export function exactMatch(options: { caseSensitive?: boolean; strip?: boolean } = {}): Scorer {
  const { caseSensitive = false, strip = true } = options;
  const normalise = (text: string) => {
    const stripped = strip ? text.trim() : text;
    return caseSensitive ? stripped : stripped.toLowerCase();
  };
  return scorer('exact_match', ({ output, expected }) => {
    if (expected === undefined) return { kind: 'not-applicable', reason: 'no expected output' };
    const matches = normalise(output) === normalise(expected);
    return binaryScore(matches, matches ? 'matches expected' : `expected "${expected}"`);
  }, { caseSensitive, strip });
}

export function contains({ caseSensitive = false } = {}): Scorer {
  const fold = folded(caseSensitive);
  return scorer('contains', ({ output, expected }) => {
    if (expected === undefined) return { kind: 'not-applicable', reason: 'no expected output' };
    const found = fold(output).includes(fold(expected));
    return binaryScore(found, found ? 'contains expected' : `does not contain "${expected}"`);
  }, { caseSensitive });
}

export function regexMatch(pattern: string): Result<Scorer, string> {
  let expression: RegExp;
  try {
    expression = new RegExp(pattern);
  } catch (error) {
    return failure(`invalid pattern: ${(error as Error).message}`);
  }
  return success(
    scorer(`regex(${pattern})`, ({ output }) => {
      const matched = expression.test(output);
      return binaryScore(matched, matched ? 'pattern found' : 'pattern not found');
    }, { pattern }),
  );
}

export function containsAll({ key = FACTS_KEY, caseSensitive = false, threshold = 1 } = {}): Scorer {
  const fold = folded(caseSensitive);
  return scorer('contains_all', ({ output, metadata }) => {
    const items = metadata[key] ?? [];
    if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
      return { kind: 'error', reason: `metadata.${key} must be a list of strings` };
    }
    if (items.length === 0) return { kind: 'not-applicable', reason: `no metadata.${key}` };
    const missing = (items as string[]).filter((item) => !fold(output).includes(fold(item)));
    const value = (items.length - missing.length) / items.length;
    const reason = missing.length === 0 ? 'all items found' : `missing: ${missing.join(', ')}`;
    return { kind: 'scored', value, passed: value >= threshold, reason };
  }, { key, caseSensitive, threshold });
}

export function levenshteinSimilarity({ minimumSimilarity = LEVENSHTEIN_PASS_SIMILARITY } = {}): Scorer {
  return scorer('levenshtein', ({ output, expected }) => {
    if (expected === undefined) return { kind: 'not-applicable', reason: 'no expected output' };
    const actual = [...output.trim().toLowerCase()];
    const wanted = [...expected.trim().toLowerCase()];
    const distance = editDistance(actual, wanted);
    const value = 1 - distance / Math.max(actual.length, wanted.length, 1);
    return { kind: 'scored', value, passed: value >= minimumSimilarity, reason: `edit distance ${distance}` };
  }, { minimumSimilarity });
}

function editDistance(from: readonly string[], to: readonly string[]): number {
  let previous = Array.from({ length: to.length + 1 }, (_, column) => column);
  for (const [row, character] of from.entries()) {
    const current = [row + 1];
    for (const [column, other] of to.entries()) {
      const substitution = previous[column]! + (character === other ? 0 : 1);
      current.push(Math.min(current[column]! + 1, previous[column + 1]! + 1, substitution));
    }
    previous = current;
  }
  return previous[to.length]!;
}
