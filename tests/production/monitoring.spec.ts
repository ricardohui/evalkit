import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkAlerts, investigate, qualityWindow } from '../../src/production/alerts.ts';
import { monitor, sampled, type ProductionSample } from '../../src/production/monitor.ts';
import { shadowDecision } from '../../src/production/shadow.ts';
import { fileProductionStore } from '../../src/production/store.ts';
import { codeAssessor, failureMode } from '../../src/suite/define.ts';
import { temporaryDirectory } from '../support/cli.ts';

const NOW = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

const polite = failureMode({ id: 'polite', title: 'The answer was rude' });
const grounded = failureMode({ id: 'grounded', title: 'The answer invented a fact' });

const samples = (count: number, passing: number, hours: number, input = 'short', mode = 'polite'): ProductionSample[] =>
  Array.from({ length: count }, (_, index) => ({
    requestId: `${hours}-${mode}-${index}`,
    at: hoursAgo(hours).toISOString(),
    input,
    output: 'o',
    verdicts: [{ failureMode: mode, assessor: 'a', outcome: index < passing ? 'pass' : 'fail', reason: '' }],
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
  const observing = async (score: Parameters<typeof codeAssessor>[0]['score']) => {
    const store = fileProductionStore(temporaryDirectory());
    const suite = { failureModes: [polite], assessors: [codeAssessor({ name: 'seen', failureMode: 'polite', score })] };
    const watch = monitor({ store, suite, rate: 0, strata: { vip: 1 }, now: () => NOW });
    await watch.observe({ requestId: 'a', input: 'mail a@b.co', output: 'call 415-555-2671', stratum: 'vip' });
    await watch.observe({ requestId: 'b', input: 'x', output: 'y' });
    return store.samples();
  };

  it('stores only sampled requests, with PII scrubbed before assessing and storage, and a verdict per failure mode', async () => {
    const seen: string[] = [];

    const stored = await observing(({ case: evalCase, record }) => {
      seen.push(evalCase.input.userMessage, record.output.text);
      return { passed: true, reason: 'fine' };
    });

    expect(stored).toMatchObject([{
      requestId: 'a', input: 'mail [EMAIL]', output: 'call [PHONE]',
      verdicts: [{ failureMode: 'polite', assessor: 'seen', outcome: 'pass', reason: 'fine' }],
    }]);
    expect(seen).toEqual(['mail [EMAIL]', 'call [PHONE]']);
  });

  it('records an assessor that fails as an error and never throws to the request', async () => {
    const stored = await observing(() => { throw new Error('down'); });

    expect(stored).toMatchObject([{ verdicts: [{ outcome: 'error' }] }]);
  });

  it('leaves out an assessor that does not apply to the request', async () => {
    const stored = await observing(() => null);

    expect(stored[0]!.verdicts).toEqual([]);
  });

  it('never rejects even when storage fails', async () => {
    const watch = monitor({
      store: { add: async () => { throw new Error('disk'); }, samples: async () => [] },
      suite: { failureModes: [], assessors: [] }, rate: 1,
    });

    await expect(watch.observe({ requestId: 'a', input: 'i', output: 'o' })).resolves.toBeUndefined();
  });

  it('ignores samples stored before verdicts existed, rather than failing on them', async () => {
    const directory = temporaryDirectory();
    writeFileSync(join(directory, 'samples.jsonl'), `${JSON.stringify({ requestId: 'old', at: NOW.toISOString(), input: 'i', output: 'o', scores: [], outcome: 'passed' })}\n`);
    const store = fileProductionStore(directory);
    await store.add(samples(1, 1, 1)[0]!);

    expect((await store.samples()).map((each) => each.requestId)).toEqual(['1-polite-0']);
  });

  it('deletes samples older than the retention period', async () => {
    const store = fileProductionStore(temporaryDirectory());
    for (const sample of [...samples(1, 1, 24 * 31), ...samples(1, 1, 1)]) await store.add(sample);

    await store.removeOlderThan(30, NOW);

    expect((await store.samples()).map((each) => each.requestId)).toEqual(['1-polite-0']);
  });
});

describe('quality windows and alerts', () => {
  it('summarises a window per failure mode', () => {
    expect(qualityWindow([...samples(4, 3, 1), ...samples(2, 2, 1, 'short', 'grounded')], hoursAgo(4), NOW)).toMatchObject({
      count: 6, modes: { polite: { passed: 3, scored: 4, rate: 0.75 }, grounded: { passed: 2, scored: 2, rate: 1 } },
    });
  });

  const alertsFor = (stored: ProductionSample[], previous: Parameters<typeof checkAlerts>[2] = [], settings?: Parameters<typeof checkAlerts>[3]) =>
    checkAlerts(stored, NOW, previous, settings).alerts.map((alert) => `${alert.level} ${alert.failureMode}`);

  it('stays quiet below 20 scored samples', () => {
    expect(alertsFor(samples(19, 0, 1))).toEqual([]);
  });

  it('warns about the failure mode whose 4 hour window breaches while its 24 hour window holds', () => {
    expect(alertsFor([...samples(20, 5, 1), ...samples(200, 200, 10)])).toEqual(['warning polite']);
  });

  it('is critical for a failure mode when its 24 hour window breaches twice running', () => {
    const bad = samples(40, 10, 1);
    const first = checkAlerts(bad, NOW, []);

    expect(first.alerts).toEqual([]);
    expect(alertsFor(bad, [{ ...first.day, to: hoursAgo(24).toISOString() }])).toEqual(['critical polite']);
    expect(alertsFor(bad, [first.day])).toEqual([]);
  });

  it('judges each failure mode against its own bar, and a healthy mode does not hide a failing one', () => {
    const mixed = [...samples(40, 10, 1), ...samples(40, 40, 1, 'short', 'grounded')];

    expect(alertsFor(mixed, [], { minimumSamples: 20, passRateThreshold: 0.8, thresholds: { polite: 0.2 } })).toEqual([]);
    expect(alertsFor(mixed, [], { minimumSamples: 20, passRateThreshold: 0.8 })).toEqual([]);
    const first = checkAlerts(mixed, NOW, []);
    expect(alertsFor(mixed, [{ ...first.day, to: hoursAgo(24).toISOString() }])).toEqual(['critical polite']);
  });

  it('lists the failing samples of the failure mode and how their inputs differ from the baseline', () => {
    const found = investigate(samples(10, 4, 1, 'a much longer question than before?'), samples(10, 10, 100), 'polite');

    expect(found.lowest).toHaveLength(5);
    expect(found.lowest.every((sample) => sample.verdicts[0]!.outcome === 'fail')).toBe(true);
    expect(found.current.averageInputLength).toBeGreaterThan(found.baseline.averageInputLength);
    expect(found.current.questionShare).toBe(1);
  });
});

describe('shadow comparison', () => {
  it('refuses to decide under 200 samples', () => {
    expect(shadowDecision(samples(199, 199, 1), samples(199, 199, 1)).decision).toBe('insufficient');
  });

  it('promotes a candidate that holds up and rolls back one that does not, naming the failure mode', () => {
    const current = samples(200, 180, 1);

    expect(shadowDecision(current, samples(200, 185, 1)).decision).toBe('promote');
    const rollback = shadowDecision(current, samples(200, 150, 1));
    expect(rollback.decision).toBe('rollback');
    expect(rollback.reasons[0]).toContain('polite');
  });

  it('rolls back when one failure mode fell even though another rose', () => {
    const current = [...samples(200, 190, 1), ...samples(200, 100, 1, 'short', 'grounded')];
    const candidate = [...samples(200, 150, 1), ...samples(200, 180, 1, 'short', 'grounded')];

    expect(shadowDecision(current, candidate).reasons.join()).toContain('polite');
  });
});
