import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';

describe('experiments, migration, dashboard and export', () => {
  it('REQ-120 REQ-122 REQ-133 REQ-136: records experiments and builds the dashboard', () => {
    const cwd = temporaryDirectory();
    const dataset = datasetFile([{ input: 'a', expected: 'a' }], cwd);
    writeFileSync(join(cwd, 'echo.mjs'), 'export default (input) => input;');
    writeFileSync(join(cwd, 'wrong.mjs'), 'export default () => "?";');
    const run = (subject: string, name: string) =>
      /report: (.*)/.exec(harness(['run', dataset, '--subject', subject, '--experiment', name], { cwd }).stdout)![1]!;
    const good = run('./echo.mjs', 'baseline prompt');
    const bad = run('./wrong.mjs', 'shorter prompt');

    const experiments = harness(['experiments'], { cwd });
    expect(experiments.stdout).toContain('shorter prompt');
    expect(experiments.stdout).toMatch(/best on capitals: .*baseline prompt/);

    expect(harness(['migrate', good, bad], { cwd }).status).toBe(1);
    expect(harness(['migrate', bad, good], { cwd }).stdout).toContain('safe to migrate');

    expect(harness(['dashboard', '--out', 'board.html'], { cwd }).status).toBe(0);
    expect(readFileSync(join(cwd, 'board.html'), 'utf8')).toContain('capitals');
  });
});
