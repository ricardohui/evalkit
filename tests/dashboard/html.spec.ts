import { describe, expect, it } from 'vitest';
import { dashboardHtml } from '../../src/dashboard/html.ts';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { binaryScore, scorer } from '../../src/scorers/base.ts';

const NOW = new Date('2026-12-03T12:00:00Z');

const aRun = async (startedAt: string, passing: boolean, input = 'q') => ({
  ...(await evaluate({
    dataset: { name: 'support', cases: [{ input, metadata: {}, tags: [] }] },
    subject: { respond: async () => success({ output: '<img src=x onerror=alert(1)>' }) },
    scorers: [scorer('exact', () => binaryScore(passing, 'because'))],
    passThreshold: 0.7,
  })),
  run: { startedAt, datasetChecksum: 'c', subject: 's', passThreshold: 0.7, scorers: [] },
});

const noProduction = { windows: [], alerts: [], samples: [] };

describe('dashboard', () => {
  it('shows latest metrics, trend, failed cases and regressions over the past 4 weeks', async () => {
    const reports = [await aRun('2026-10-01T00:00:00Z', true, 'ancient'), await aRun('2026-11-20T00:00:00Z', true), await aRun('2026-12-01T00:00:00Z', false)];

    const html = dashboardHtml(reports, noProduction, { now: NOW, weeks: 4 });

    expect(html).toContain('support');
    expect(html).toContain('0.0%');
    expect(html).toContain('regression');
    expect(html).toContain('<svg');
    expect(html).not.toContain('2026-10-01');
  });

  it('escapes everything that came from a subject, case or sample', async () => {
    const html = dashboardHtml(
      [await aRun('2026-12-01T00:00:00Z', false, '<script>x</script>')],
      {
        windows: [{ from: '2026-12-02T00:00:00Z', to: '2026-12-03T00:00:00Z', count: 1, passRate: 0, scorers: { '<b>': 0 } }],
        alerts: [{ id: 'a', level: 'critical', at: '2026-12-03T00:00:00Z', message: '<i>bad</i>' }],
        samples: [{ requestId: '"><svg>', at: '2026-12-02T12:00:00Z', input: '<script>y</script>', output: 'o', scores: [], outcome: 'failed' }],
      },
      { now: NOW, weeks: 4 },
    );

    for (const raw of ['<script', '<img', '<i>bad', '<b>', '"><svg>']) expect(html).not.toContain(raw);
    expect(html).toContain('Quality windows');
    expect(html).toContain('critical');
  });
});
