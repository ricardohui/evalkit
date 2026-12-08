import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { monitor } from '../../src/production/monitor.ts';
import { fileProductionStore } from '../../src/production/store.ts';
import { codeAssessor, failureMode } from '../../src/suite/define.ts';
import { harness, temporaryDirectory } from '../support/cli.ts';

const polite = failureMode({ id: 'polite', title: 'The answer was rude' });
const assessing = (passed: boolean) => ({
  failureModes: [polite],
  assessors: [codeAssessor({ name: 'tone', failureMode: 'polite', score: () => ({ passed, reason: '' }) })],
});

const SUITE = `
import { caseOf, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';
const polite = failureMode({ id: 'polite', title: 'The answer was rude' });
export default defineSuite({
  id: 'watched',
  target: targets.inProcess(() => ''),
  failureModes: [polite],
  cases: [caseOf({ id: 'a', input: { userMessage: 'hi' } })],
  assessors: [codeAssessor({ name: 'tone', failureMode: 'polite', score: () => ({ passed: true, reason: '' }) })],
  thresholds: { polite: { minPassRate: 0.8 } },
});
`;

describe('evalkit monitor', () => {
  it('REQ-103 REQ-105 REQ-106: turns observed requests into a digest, a warning and a recorded outcome', async () => {
    const cwd = temporaryDirectory();
    writeFileSync(`${cwd}/watched.eval.ts`, SUITE);
    const store = fileProductionStore(`${cwd}/production`);
    const older = monitor({ store, rate: 1, suite: assessing(true), now: () => new Date(Date.now() - 10 * 3_600_000) });
    for (let index = 0; index < 200; index++) await older.observe({ requestId: `old-${index}`, input: 'i', output: 'o' });
    const recent = monitor({ store, rate: 1, suite: assessing(false) });
    for (let index = 0; index < 25; index++) await recent.observe({ requestId: `new-${index}`, input: 'i', output: 'o' });

    const check = harness(['monitor', 'check', 'watched.eval.ts'], { cwd });
    const alertId = /WARNING (\S+):/.exec(check.stdout)![1]!;

    expect(check.stdout).toContain('last 24 h: 225 samples');
    expect(check.stdout).toContain('polite 88.9% (200/225)');
    expect(check.stdout).toMatch(/WARNING \S+: polite: pass rate 0\.0% over the last 4 h \(25 samples\) is below 80%/);
    expect(harness(['monitor', 'outcome', alertId, 'transient'], { cwd }).status).toBe(0);
    expect((await store.alerts())[0]).toMatchObject({ outcome: 'transient', failureMode: 'polite' });
  });

  it('needs the suite whose failure modes it checks', () => {
    const { status, stderr } = harness(['monitor', 'check'], { cwd: temporaryDirectory() });

    expect(status).toBe(2);
    expect(stderr).toContain('usage: evalkit monitor check <file.eval.ts>');
  });
});
