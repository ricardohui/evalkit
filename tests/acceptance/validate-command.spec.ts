import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness } from '../support/cli.ts';

describe('harness validate', () => {
  it('REQ-003 REQ-004: reports warnings and statistics and succeeds', () => {
    const { status, stdout } = harness(['validate', datasetFile([{ input: 'q', tags: ['a'] }])]);

    expect(status).toBe(0);
    expect(stdout).toContain('warning: no case has an expected output');
    expect(stdout).toContain('1 cases, 0 with expected');
    expect(stdout).toContain('a=1');
  });

  it('REQ-001: exits 2 on a file that cannot be loaded', () => {
    expect(harness(['validate', datasetFile([{ input: '' }])]).status).toBe(2);
  });

  it.each(readdirSync('templates'))('REQ-008: the %s template validates', (template) => {
    expect(harness(['validate', join('templates', template)]).status).toBe(0);
  });
});
