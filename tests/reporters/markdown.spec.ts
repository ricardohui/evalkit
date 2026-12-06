import { describe, expect, it } from 'vitest';
import { compareWithBaseline } from '../../src/ci/regression.ts';
import { markdownReport } from '../../src/reporters/markdown.ts';
import { aReport, aResult } from '../support/reports.ts';

const baseline = aReport([aResult('<b>|q', 'passed', { exact_match: 1 }, ['refund'])]);
const current = aReport([aResult('<b>|q', 'failed', { exact_match: 0 }, ['refund'])]);

describe('markdown report', () => {
  it('shows counts, scorers, regression and failed cases with content escaped', () => {
    const comparison = compareWithBaseline(current, baseline, 0.05);

    const text = markdownReport(current, comparison.ok ? comparison.value : undefined);

    expect(text).toContain('0/1 passed (0.0%)');
    expect(text).toContain('| exact_match | 0.00 |');
    expect(text).toContain('New failures (1)');
    expect(text).toContain('<details>');
    expect(text).toContain('&lt;b&gt;\\|q');
    expect(text).not.toContain('<b>');
  });

  it('summarises affected scenarios in plain language', () => {
    const text = markdownReport(current, undefined, {
      scenarios: { refund: 'customers asking for refunds' },
      dimensions: { exact_match: 'accuracy' },
    });

    expect(text).toContain('1 case failing in customers asking for refunds (accuracy)');
  });
});
