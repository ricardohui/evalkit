import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';

describe('evalkit dataset', () => {
  it('REQ-005 REQ-007 REQ-131: registers a dataset, grows it from a failure, and compares versions', () => {
    const cwd = temporaryDirectory();
    const dataset = datasetFile([{ input: 'capital of France?', expected: 'Paris' }], cwd);
    writeFileSync(join(cwd, 'agent.mjs'), 'export default () => "Lyon";');

    expect(harness(['dataset', 'register', dataset, '--version', 'v1', '--changelog', 'first'], { cwd }).status).toBe(0);
    const run = harness(['run', 'registry:capitals', '--subject', './agent.mjs'], { cwd });
    const report = /report: (.*)/.exec(run.stdout)![1]!;
    expect(JSON.parse(readFileSync(join(cwd, report), 'utf8')).run.datasetVersion).toBe('v1');

    const failureInput = 'capital of France, please?';
    const edited = JSON.parse(readFileSync(join(cwd, report), 'utf8'));
    edited.results[0].evalCase.input = failureInput;
    writeFileSync(join(cwd, report), JSON.stringify(edited));
    const added = harness(
      ['dataset', 'add-failure', report, '--case', edited.results[0].caseId, '--name', 'capitals', '--version', 'v2', '--changelog', 'from failure', '--expected', 'Paris'],
      { cwd },
    );
    expect(added.stderr).toBe('');

    expect(harness(['dataset', 'history', 'capitals'], { cwd }).stdout).toContain('v2');
    const compared = harness(['compare', 'registry:capitals@v1', 'registry:capitals@v2'], { cwd });
    expect(compared.stdout).toContain(`added: ${failureInput}`);
  });
});
