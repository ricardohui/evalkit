import { describe, expect, it } from 'vitest';
import { dashboardHtml } from '../../src/dashboard/html.ts';
import type { SuiteExperiment } from '../../src/experiments/suite-log.ts';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const run = (at: string, rate: number, extra: Partial<SuiteExperiment> = {}): SuiteExperiment => ({
  at, suiteId: 'unit-test-skill', description: '', target: { label: 'headlessAgent bedrock', model: 'nova-pro' },
  cases: 6, trialsPerCase: 3, costUsd: 0.11,
  modes: [{ id: 'skill_misfired', passed: Math.round(rate * 18), scored: 18, rate }], ...extra,
});
const board = (runs: SuiteExperiment[], weeks = 4) => dashboardHtml({ windows: [], alerts: [], samples: [] }, { now: NOW, weeks }, runs);

describe('the dashboard for suite runs', () => {
  it('shows, for each suite and failure mode, the pass rate over time with a chart', () => {
    const html = board([run('2026-12-01T00:00:00.000Z', 1), run('2026-12-05T00:00:00.000Z', 0.5, { description: 'weaker skill' })]);

    expect(html).toContain('unit-test-skill');
    expect(html).toContain('skill_misfired');
    expect(html).toContain('50.0%');
    expect(html).toContain('weaker skill');
    expect(html).toMatch(/<polyline[^>]*points="[^"]+ [^"]+"/);
  });

  it('shows the prompt version a run used', () => {
    const html = board([run('2026-12-05T00:00:00.000Z', 1, { target: { label: 'agent', prompt: 'support@v2' } })]);

    expect(html).toContain('support@v2');
  });

  it('leaves out runs older than the period', () => {
    const html = board([run('2026-10-01T00:00:00.000Z', 0.25)]);

    expect(html).not.toContain('25.0%');
  });

  it('does not let a description run as markup', () => {
    const html = board([run('2026-12-05T00:00:00.000Z', 1, { description: '<script>alert(1)</script>' })]);

    expect(html).not.toContain('<script>alert');
    expect(html).toContain('&#60;script&#62;');
  });
});
