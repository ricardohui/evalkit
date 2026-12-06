import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('case study: support agent', () => {
  it('REQ-140: has at least 30 cases', () => {
    expect(JSON.parse(readFileSync('examples/support-agent/dataset.json', 'utf8')).length).toBeGreaterThanOrEqual(30);
  });

  it('REQ-141: measures a baseline, groups failures, improves and passes the gate, the same every time', () => {
    const run = () => spawnSync(process.execPath, [resolve('examples/support-agent/evaluate.ts')], { encoding: 'utf8' });

    const first = run();

    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('8 x billing: ');
    expect(first.stdout).toMatch(/pass rate \d+\.\d% to 100\.0%/);
    expect(first.stdout).toContain('gate passed');
    const withoutTimings = (text: string) => text.replace(/\d+ ms/g, '');
    expect(withoutTimings(run().stdout)).toBe(withoutTimings(first.stdout));
  });
});
