import { parse as parseScript } from '@babel/parser';
import { binaryScore, scorer, type Scorer } from './base.ts';
import { parseJson } from './parse-json.ts';

const unfenced = (text: string) => /```[^\n]*\n([\s\S]*?)```/.exec(text)?.[1] ?? text;

export function jsonSyntax(): Scorer {
  return scorer('json_syntax', ({ output }) => {
    const document = parseJson(unfenced(output));
    return binaryScore(document.ok, document.ok ? 'valid JSON' : document.error);
  });
}

export function typeScriptSyntax(): Scorer {
  return scorer('typescript_syntax', ({ output }) => {
    try {
      parseScript(unfenced(output), { sourceType: 'module', plugins: ['typescript'] });
      return binaryScore(true, 'valid TypeScript');
    } catch (error) {
      return binaryScore(false, (error as Error).message);
    }
  });
}
