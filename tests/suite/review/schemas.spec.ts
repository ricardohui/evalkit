import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { publishedSchemas } from '../../../src/suite/review/schemas.ts';

describe('published JSON Schemas', () => {
  it.each(Object.entries(publishedSchemas()))('REQ-206: %s matches what the server checks (pnpm schemas rewrites it)', (name, schema) => {
    expect(JSON.parse(readFileSync(`schemas/${name}`, 'utf8'))).toEqual(schema);
  });

  it('REQ-206: lets a producer leave out what has a default', () => {
    const item = publishedSchemas()['review-item.v1.json'] as { required: string[] };

    expect(item.required).toEqual(expect.arrayContaining(['schema', 'itemId', 'record']));
    expect(item.required).not.toContain('blind');
    expect(item.required).not.toContain('case');
  });
});
