import { describe, expect, it } from 'vitest';
import { jsonSyntax, typeScriptSyntax } from '../../src/scorers/code.ts';
import { scoring } from '../support/scoring.ts';

describe('code scorers', () => {
  it('syntax: reads code out of a markdown fence', async () => {
    expect(await scoring(typeScriptSyntax(), 'Here:\n```ts\nconst a: number = 1;\n```')).toMatchObject({ passed: true });
    expect(await scoring(typeScriptSyntax(), 'const = ;')).toMatchObject({ passed: false });
    expect(await scoring(jsonSyntax(), '```json\n{"a":1}\n```')).toMatchObject({ passed: true });
    expect(await scoring(jsonSyntax(), '{a:1}')).toMatchObject({ passed: false });
  });
});
