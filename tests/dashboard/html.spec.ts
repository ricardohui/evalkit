import { describe, expect, it } from 'vitest';
import { dashboardHtml } from '../../src/dashboard/html.ts';

const NOW = new Date('2026-12-03T12:00:00Z');

describe('dashboard', () => {
  it('says so when nothing ran in the period', () => {
    const html = dashboardHtml({ windows: [], alerts: [], samples: [] }, { now: NOW, weeks: 4 });

    expect(html).toContain('No runs in this period.');
  });

  it('escapes everything that came from an alert, a window or a sample', () => {
    const html = dashboardHtml(
      {
        windows: [{ from: '2026-12-02T00:00:00Z', to: '2026-12-03T00:00:00Z', count: 1, modes: { '<b>': { passed: 0, scored: 1, rate: 0 } } }],
        alerts: [{ id: 'a', level: 'critical', failureMode: '<u>', at: '2026-12-03T00:00:00Z', message: '<i>bad</i>' }],
        samples: [{ requestId: '"><svg>', at: '2026-12-02T12:00:00Z', input: '<script>y</script>', output: 'o', verdicts: [{ failureMode: '<em>', assessor: 'a', outcome: 'fail', reason: '<q>' }] }],
      },
      { now: NOW, weeks: 4 },
    );

    for (const raw of ['<script', '<img', '<i>bad', '<b>', '<u>', '<em>', '"><svg>']) expect(html).not.toContain(raw);
    expect(html).toContain('Quality windows');
    expect(html).toContain('critical');
  });
});
