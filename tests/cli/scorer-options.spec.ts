import { describe, expect, it } from 'vitest';
import { scorerFrom } from '../../src/cli/scorer-options.ts';

const nameOf = async (specification: string) => {
  const built = await scorerFrom(specification);
  return built.ok ? built.value.name : built.error;
};

describe('scorer specifications', () => {
  it.each([
    ['exact_match', 'exact_match'],
    ['contains', 'contains'],
    ['contains_all', 'contains_all'],
    ['contains_any:yes,no', 'contains_any'],
    ['forbidden:as an AI', 'no_forbidden_content'],
    ['length_max:20', 'length_range'],
    ['regex:\\d+', 'regex(\\d+)'],
    ['levenshtein', 'levenshtein'],
    ['json_match', 'json_match'],
    ['json_syntax', 'json_syntax'],
    ['typescript_syntax', 'typescript_syntax'],
  ])('builds %s', async (specification, name) => {
    expect(await nameOf(specification)).toBe(name);
  });

  it('marks a scorer required with a leading !', async () => {
    const built = await scorerFrom('!contains');

    expect(built.ok && built.value.required).toBe(true);
  });

  it('explains unknown names and missing or bad arguments', async () => {
    expect(await nameOf('nope')).toContain('unknown scorer');
    expect(await nameOf('regex')).toContain('needs an argument');
    expect(await nameOf('length_max:many')).toContain('whole number');
    expect(await nameOf('json_schema:/nowhere.json')).toContain('/nowhere.json');
  });
});
