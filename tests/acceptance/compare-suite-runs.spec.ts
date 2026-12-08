import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';

const resultOf = (suiteId: string, label: string, passing: number, count = 20) => ({
  suiteId,
  startedAt: '2026-12-07T00:00:00.000Z',
  target: { label },
  trials: Array.from({ length: count }, (_, index) => ({
    caseId: `c${index}`, trial: 1, judgements: [{ assessor: 'tone', failureMode: 'rude', outcome: index < passing ? 'pass' : 'fail', reason: '' }],
  })),
});

function compare(a: object, b: object) {
  const cwd = temporaryDirectory();
  writeFileSync(join(cwd, 'a.json'), JSON.stringify(a));
  writeFileSync(join(cwd, 'b.json'), JSON.stringify(b));
  return harness(['compare-runs', 'a.json', 'b.json'], { cwd });
}

describe('REQ-221: comparing two results of a suite', () => {
  it('reports each failure mode with the difference, its interval, a verdict and the cases that changed', () => {
    const { stdout, status } = compare(resultOf('tone', 'prompt v1', 5), resultOf('tone', 'prompt v2', 19));

    expect(status).toBe(0);
    expect(stdout).toContain('A: a.json (prompt v1)');
    expect(stdout).toContain('B: b.json (prompt v2)');
    expect(stdout).toMatch(/rude: A 25\.0%, B 95\.0%, difference \+70\.0 points \(95% interval \+\d+\.\d to \+\d+\.\d\): better/);
    expect(stdout).toContain('c10 rude: A 0 / 1, B 1 / 1');
  });

  it('names the registered prompt version each result used', () => {
    const withPrompt = (prompt: string) => ({ ...resultOf('tone', 'agent', 5), target: { label: 'agent', prompt } });

    const { stdout } = compare(withPrompt('support@v1'), withPrompt('support@v2'));

    expect(stdout).toContain('A: a.json (agent, prompt support@v1)');
    expect(stdout).toContain('B: b.json (agent, prompt support@v2)');
  });

  it('names the dataset version each result ran', () => {
    const on = (dataset: string) => ({ ...resultOf('tone', 'agent', 5), dataset });

    const { stdout } = compare(on('support@v1'), on('support@v2'));

    expect(stdout).toContain('A: a.json (agent, dataset support@v1)');
    expect(stdout).toContain('B: b.json (agent, dataset support@v2)');
  });

  it('refuses a file that is not the result of a suite run', () => {
    const { stderr, status } = compare(resultOf('tone', 'x', 5), { notAResult: true });

    expect(status).toBe(2);
    expect(stderr).toContain('b.json is not the result of a suite run');
  });

  it('refuses results of different suites', () => {
    const { stderr, status } = compare(resultOf('tone', 'x', 5), resultOf('other', 'y', 5));

    expect(status).toBe(2);
    expect(stderr).toContain('different suites');
  });
});
