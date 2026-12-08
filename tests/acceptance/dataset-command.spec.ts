import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';

describe('evalkit dataset', () => {
  it('REQ-005 REQ-131: registers versions, lists their history and compares them', () => {
    const cwd = temporaryDirectory();
    const first = datasetFile([{ input: 'capital of France?', expected: 'Paris' }], cwd);
    const second = join(cwd, 'more.json');
    writeFileSync(second, JSON.stringify([{ input: 'capital of France?', expected: 'Paris' }, { input: 'capital of Spain?', expected: 'Madrid' }]));
    const register = (file: string, version: string) =>
      harness(['dataset', 'register', file, '--name', 'capitals', '--version', version, '--changelog', `made ${version}`], { cwd });

    expect(register(first, 'v1').status).toBe(0);
    expect(register(second, 'v2').status).toBe(0);
    expect(register(second, 'v2').status).toBe(2);

    expect(harness(['dataset', 'history', 'capitals'], { cwd }).stdout).toMatch(/v1.*1 cases[\s\S]*v2.*2 cases/);
    const compared = harness(['compare', 'registry:capitals@v1', 'registry:capitals@v2'], { cwd });
    expect(compared.stdout).toContain('added: capital of Spain?');
  });
});
