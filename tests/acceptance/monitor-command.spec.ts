import { describe, expect, it } from 'vitest';
import { monitor } from '../../src/production/monitor.ts';
import { fileProductionStore } from '../../src/production/store.ts';
import { binaryScore, scorer } from '../../src/scorers/base.ts';
import { harness, temporaryDirectory } from '../support/cli.ts';

describe('evalkit monitor', () => {
  it('REQ-103 REQ-105 REQ-106: turns observed requests into a digest, a warning and a recorded outcome', async () => {
    const cwd = temporaryDirectory();
    const store = fileProductionStore(`${cwd}/production`);
    const older = monitor({ store, rate: 1, scorers: [scorer('s', () => binaryScore(true, ''))], now: () => new Date(Date.now() - 10 * 3_600_000) });
    for (let index = 0; index < 200; index++) await older.observe({ requestId: `old-${index}`, input: 'i', output: 'o' });
    const recent = monitor({ store, rate: 1, scorers: [scorer('s', () => binaryScore(false, ''))] });
    for (let index = 0; index < 25; index++) await recent.observe({ requestId: `new-${index}`, input: 'i', output: 'o' });

    const check = harness(['monitor', 'check'], { cwd });
    const alertId = /WARNING (\S+):/.exec(check.stdout)![1]!;

    expect(check.stdout).toContain('last 24 h: 225 samples');
    expect(harness(['monitor', 'outcome', alertId, 'transient'], { cwd }).status).toBe(0);
    expect((await store.alerts())[0]).toMatchObject({ outcome: 'transient' });
  });
});
