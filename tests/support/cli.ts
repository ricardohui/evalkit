import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cli = resolve('src/cli/main.ts');

export const harness = (args: string[], options: { claudeCommand?: string; cwd?: string } = {}) =>
  spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    cwd: options.cwd ?? process.cwd(),
    env: { ...process.env, HARNESS_CLAUDE_COMMAND: options.claudeCommand ?? '/nowhere/claude' },
  });

export const temporaryDirectory = () => mkdtempSync(join(tmpdir(), 'harness-'));

export const datasetFile = (cases: object[], directory = temporaryDirectory()) => {
  const path = join(directory, 'capitals.json');
  writeFileSync(path, JSON.stringify(cases));
  return path;
};
