import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';

describe('evalkit annotate', () => {
  it('REQ-090..094: queues failures, saves each answer, resumes and reports agreement', () => {
    const cwd = temporaryDirectory();
    const dataset = datasetFile([{ input: 'one', expected: 'x' }, { input: 'two', expected: 'y' }], cwd);
    writeFileSync(join(cwd, 'wrong.mjs'), 'export default () => "?";');
    const report = /report: (.*)/.exec(harness(['run', dataset, '--subject', './wrong.mjs'], { cwd }).stdout)![1]!;
    harness(['annotate', 'create', report, '--strategy', 'failures', '--out', 'batch.json'], { cwd });
    const answer = (annotator: string, input: string) =>
      spawnSync(process.execPath, [resolve('src/cli/main.ts'), 'annotate', 'do', 'batch.json', '--annotator', annotator], { cwd, input, encoding: 'utf8' });

    const first = answer('ann', '9\n2\nwrong\nnot a capital\nq\n');
    expect(first.stdout).toContain('enter 1 to 5');
    expect(JSON.parse(readFileSync(join(cwd, 'batch.json'), 'utf8')).annotations).toMatchObject([
      { annotator: 'ann', score: 2, label: 'wrong', reasoning: 'not a capital' },
    ]);
    answer('ann', '3\n\n\n');
    answer('bob', '2\n\n\n3\n\n\n');

    expect(harness(['annotate', 'status', 'batch.json'], { cwd }).stdout).toContain('2/2 annotated, complete');
    expect(harness(['annotate', 'agreement', 'batch.json'], { cwd }).stdout).toContain('within one 100.0%');
  });
});
