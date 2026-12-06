import { describe, expect, it } from 'vitest';
import { binaryScore, scorer } from '../../src/scorers/base.ts';
import { checkAlerts, qualityWindow, investigate } from '../../src/production/alerts.ts';
import { monitor, sampled, type ProductionSample } from '../../src/production/monitor.ts';
import { shadowDecision } from '../../src/production/shadow.ts';
import { fileProductionStore } from '../../src/production/store.ts';
import { temporaryDirectory } from '../support/cli.ts';

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const samples = (count: number, passing: number, hours: number, input = 'short'): ProductionSample[] =>
  Array.from({ length: count }, (_, index) => ({
    requestId: `${hours}-${index}`,
    at: hoursAgo(hours).toISOString(),
    input,
    output: 'o',
    outcome: index < passing ? 'passed' : 'failed',
    scores: [{ scorer: 's', kind: 'scored', value: index < passing ? 1 : 0, passed: index < passing, reason: '' }],
  }));

describe('sampling', () => {
  it('is deterministic per request and close to the rate, per stratum', () => {
    const ids = Array.from({ length: 4000 }, (_, index) => `request-${index}`);
    const share = (rate: number) => ids.filter((id) => sampled(id, rate)).length / ids.length;

    expect(share(0.05)).toBeCloseTo(0.05, 1);
    expect(sampled('request-1', 0.5)).toBe(sampled('request-1', 0.5));
    expect(share(0)).toBe(0);
    expect(share(1)).toBe(1);
  });
});

describe('monitor', () => {
  const observing = async (check = scorer('s', () => binaryScore(true, ''))) => {
    const store = fileProductionStore(temporaryDirectory());
    const watch = monitor({ store, scorers: [check], rate: 0, strata: { vip: 1 }, now: () => NOW });
    await watch.observe({ requestId: 'a', input: 'mail a@b.co', output: 'call 415-555-2671', stratum: 'vip' });
    await watch.observe({ requestId: 'b', input: 'x', output: 'y' });
    return store.samples();
  };

  it('stores only sampled requests, with PII scrubbed before scoring and storage', async () => {
    const seen: string[] = [];

    const stored = await observing(scorer('s', ({ input, output }) => (seen.push(input, output), binaryScore(true, ''))));

    expect(stored).toMatchObject([{ requestId: 'a', input: 'mail [EMAIL]', output: 'call [PHONE]', outcome: 'passed' }]);
    expect(seen).toEqual(['mail [EMAIL]', 'call [PHONE]']);
  });

  it('records a failing scorer and never throws to the request', async () => {
    const stored = await observing(scorer('s', () => { throw new Error('down'); }));

    expect(stored).toMatchObject([{ outcome: 'errored' }]);
  });

  it('never rejects even when storage fails', async () => {
    const watch = monitor({
      store: { add: async () => { throw new Error('disk'); }, samples: async () => [] },
      scorers: [], rate: 1,
    });

    await expect(watch.observe({ requestId: 'a', input: 'i', output: 'o' })).resolves.toBeUndefined();
  });

  it('deletes samples older than the retention period', async () => {
    const store = fileProductionStore(temporaryDirectory());
    for (const sample of [...samples(1, 1, 24 * 31), ...samples(1, 1, 1)]) await store.add(sample);

    await store.removeOlderThan(30, NOW);

    expect((await store.samples()).map((each) => each.requestId)).toEqual(['1-0']);
  });
});

describe('quality windows and alerts', () => {
  it('summarises a window', () => {
    expect(qualityWindow(samples(4, 3, 1), hoursAgo(4), NOW)).toMatchObject({ count: 4, passRate: 0.75, scorers: { s: 0.75 } });
  });

  const levels = (stored: ProductionSample[], previous: Parameters<typeof checkAlerts>[2] = []) =>
    checkAlerts(stored, NOW, previous).alerts.map((alert) => alert.level);

  it('stays quiet below 20 samples', () => {
    expect(levels(samples(19, 0, 1))).toEqual([]);
  });

  it('warns when only the 4 hour window breaches', () => {
    expect(levels([...samples(20, 5, 1), ...samples(200, 200, 10)])).toEqual(['warning']);
  });

  it('is critical when the 24 hour window breaches twice running', () => {
    const bad = samples(40, 10, 1);
    const first = checkAlerts(bad, NOW, []);

    expect(first.alerts).toEqual([]);
    expect(levels(bad, [{ ...first.day, to: hoursAgo(24).toISOString() }])).toEqual(['critical']);
    expect(levels(bad, [first.day])).toEqual([]);
  });

  it('lists the weakest samples and how their inputs differ from the baseline', () => {
    const found = investigate(samples(10, 4, 1, 'a much longer question than before?'), samples(10, 10, 100));

    expect(found.lowest).toHaveLength(5);
    expect(found.lowest[0]?.outcome).toBe('failed');
    expect(found.current.averageInputLength).toBeGreaterThan(found.baseline.averageInputLength);
    expect(found.current.questionShare).toBe(1);
  });
});

describe('shadow comparison', () => {
  it('refuses to decide under 200 samples', () => {
    expect(shadowDecision(samples(199, 199, 1), samples(199, 199, 1)).decision).toBe('insufficient');
  });

  it('promotes a candidate that holds up and rolls back one that does not', () => {
    const current = samples(200, 180, 1);

    expect(shadowDecision(current, samples(200, 185, 1)).decision).toBe('promote');
    expect(shadowDecision(current, samples(200, 150, 1)).decision).toBe('rollback');
  });
});
