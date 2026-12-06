import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PURE_SOURCES = ['src/scorers', 'src/runners', 'src/types.ts', 'src/result.ts'];

const OUTSIDE_WORLD = /node:(fs|child_process|http|https|net)|@aws-sdk|claude-headless|\/bedrock\.ts|\/cli\//;

const filesUnder = (path: string): string[] =>
  path.endsWith('.ts')
    ? [path]
    : readdirSync(path, { withFileTypes: true }).flatMap((entry) => filesUnder(join(path, entry.name)));

const importsOf = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*'([^']+)'/g)].map((match) => match[1]!);

describe('architecture', () => {
  it('keeps scoring and running free of files, processes and providers', () => {
    const violations = PURE_SOURCES.flatMap(filesUnder).flatMap((file) =>
      importsOf(file)
        .filter((specifier) => OUTSIDE_WORLD.test(specifier))
        .map((specifier) => `${file} imports ${specifier}`),
    );

    expect(violations).toEqual([]);
  });
});
