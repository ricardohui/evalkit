import { describe, expect, it } from 'vitest';
import { migrationCheck } from '../../src/experiments/migration.ts';
import { bestExperiment, experimentLog, type Experiment } from '../../src/experiments/log.ts';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { scorer } from '../../src/scorers/base.ts';
import { temporaryDirectory } from '../support/cli.ts';

const anExperiment = (id: string, passRate: number, datasetChecksum = 'x'): Experiment => ({
  id, description: id, at: 'now', model: 'm', datasetName: 'd', datasetChecksum, passRate, scorers: {}, regressed: false,
});

describe('experiment log', () => {
  it('keeps history and finds the best on the same dataset version', async () => {
    const log = experimentLog(`${temporaryDirectory()}/experiments.json`);
    for (const each of [anExperiment('a', 0.5), anExperiment('b', 0.9, 'other'), anExperiment('c', 0.7)]) await log.add(each);

    const history = await log.history();

    expect(history).toMatchObject({ ok: true, value: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
    expect(history.ok && bestExperiment(history.value, 'x')?.id).toBe('c');
  });
});

describe('migration check', () => {
  const report = (values: Record<string, number>) =>
    evaluate({
      dataset: { name: 'd', cases: Object.keys(values).map((input) => ({ input, metadata: {}, tags: [] })) },
      subject: { respond: async () => success({ output: 'o' }) },
      scorers: [scorer('s', ({ input }) => ({ kind: 'scored', value: values[input]!, passed: values[input]! >= 0.7, reason: '' }))],
      passThreshold: 0.7,
    });

  it('is unsafe when any metric drops beyond tolerance, listing the cases that moved', async () => {
    const check = migrationCheck(await report({ a: 1, b: 0.8, c: 0.1 }), await report({ a: 0.4, b: 0.8, c: 0.9 }), 0.05);

    expect(check).toMatchObject({ safe: true, regressed: ['a'], improved: ['c'] });
    expect(migrationCheck(await report({ a: 1 }), await report({ a: 0.9 }), 0.05)).toMatchObject({ safe: false, reasons: ['s fell from 1.00 to 0.90'] });
  });
});
