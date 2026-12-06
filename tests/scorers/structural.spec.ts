import { describe, expect, it } from 'vitest';
import { jsonMatch, jsonSchemaValid } from '../../src/scorers/structural.ts';
import { scoring } from '../support/scoring.ts';

const personSchema = {
  type: 'object',
  required: ['name'],
  properties: { name: { type: 'string' }, ages: { type: 'array', items: { type: 'integer' } } },
};

const validate = async (output: string) => {
  const scorer = jsonSchemaValid(personSchema);
  if (!scorer.ok) throw new Error(scorer.error);
  return scoring(scorer.value, output);
};
describe('structural scorers', () => {
  it('json schema: reports the failing path, and booleans are not numbers', async () => {
    expect(await validate('{"name":"a","ages":[1]}')).toMatchObject({ passed: true });
    expect(await validate('{"name":"a","ages":[true]}')).toMatchObject({ passed: false, reason: '$.ages[0]: expected integer' });
    expect(await validate('{}')).toMatchObject({ reason: '$.name: required' });
    expect(await validate('nope')).toMatchObject({ passed: false });
  });

  it('json schema: rejects keywords it cannot enforce', () => {
    expect(jsonSchemaValid({ type: 'string', minLength: 2 })).toMatchObject({ ok: false });
  });

  it('json match: compares values and types field by field', async () => {
    const expected = '{"id":1,"tags":["a"],"city":"x"}';

    expect(await scoring(jsonMatch(), '{"id":"1","tags":["a"],"city":"x"}', { expected })).toMatchObject({ value: 2 / 3 });
    expect(await scoring(jsonMatch({ fields: ['tags'] }), '{"tags":["a"]}', { expected })).toMatchObject({ value: 1, passed: true });
    expect(await scoring(jsonMatch(), 'nope', { expected })).toMatchObject({ value: 0 });
    expect(await scoring(jsonMatch(), '{}', { expected: '[1]' })).toMatchObject({ kind: 'error' });
    expect(await scoring(jsonMatch(), '{}')).toMatchObject({ kind: 'not-applicable' });
  });
});
