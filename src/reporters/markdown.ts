import { percent } from '../ci/gate.ts';
import type { Comparison } from '../ci/regression.ts';
import type { CaseResult, Report } from '../types.ts';

const LISTED_CHANGES = 10;
const LISTED_FAILURES = 20;
const INPUT_PREVIEW = 80;
const OUTPUT_PREVIEW = 300;

export type PlainLanguage = {
  readonly scenarios: Readonly<Record<string, string>>;
  readonly dimensions: Readonly<Record<string, string>>;
};

const escaped = (text: string, length: number) =>
  text
    .slice(0, length)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '\\|')
    .replaceAll('`', '\\`')
    .replaceAll('@', '&#64;')
    .replace(/\s+/g, ' ');

export function markdownReport(report: Report, comparison?: Comparison, language?: PlainLanguage): string {
  const failures = report.results.filter((result) => result.outcome !== 'passed');
  return [
    `## Eval report: ${escaped(report.datasetName, INPUT_PREVIEW)}`,
    ...(language ? stakeholderSummary(failures, language) : []),
    '',
    `${report.passed}/${report.total} passed (${percent(report.passRate)}), ${report.failed} failed, ${report.errored} errored`,
    ...(report.unreliable ? ['', '**Unreliable: more than 5% of cases errored.**'] : []),
    '',
    '| Scorer | Average | Errors |',
    '|---|---|---|',
    ...report.scorers.map(({ name, average, errors }) =>
      `| ${escaped(name, INPUT_PREVIEW)} | ${average === null ? 'n/a' : average.toFixed(2)} | ${errors} |`),
    ...(comparison ? regressionSection(comparison) : []),
    ...failedCases(failures),
  ].join('\n');
}

function regressionSection({ regressed, deltas, missingScorers, newFailures, newPasses }: Comparison): string[] {
  const listed = (title: string, inputs: readonly string[]) =>
    inputs.length === 0
      ? []
      : ['', `### ${title} (${inputs.length})`, ...inputs.slice(0, LISTED_CHANGES).map((input) => `- ${escaped(input, INPUT_PREVIEW)}`)];
  return [
    '',
    `### ${regressed ? 'Regression detected' : 'No regression'}`,
    ...deltas.map(({ metric, baseline, current }) => `- ${escaped(metric, INPUT_PREVIEW)}: ${baseline.toFixed(2)} → ${current.toFixed(2)}`),
    ...missingScorers.map((name) => `- ${escaped(name, INPUT_PREVIEW)}: no longer scored`),
    ...listed('New failures', newFailures),
    ...listed('New passes', newPasses),
  ];
}

function failedCases(failures: readonly CaseResult[]): string[] {
  if (failures.length === 0) return [];
  return [
    '',
    '<details>',
    `<summary>Failed cases (${failures.length})</summary>`,
    '',
    ...failures.slice(0, LISTED_FAILURES).map((result) => {
      const detail = result.outcome === 'errored'
        ? result.error
        : result.scores.map((score) => `${score.scorer}: ${score.reason}`).join('; ');
      return `- **${escaped(result.evalCase.input, INPUT_PREVIEW)}** → ${escaped(result.output ?? '', OUTPUT_PREVIEW)} (${escaped(detail, OUTPUT_PREVIEW)})`;
    }),
    '',
    '</details>',
  ];
}

function stakeholderSummary(failures: readonly CaseResult[], { scenarios, dimensions }: PlainLanguage): string[] {
  return Object.entries(scenarios).flatMap(([tag, scenario]) => {
    const affected = failures.filter((result) => result.evalCase.tags.includes(tag));
    if (affected.length === 0) return [];
    const degraded = new Set(
      affected.flatMap((result) =>
        result.scores.flatMap((score) =>
          score.kind === 'scored' && !score.passed ? [dimensions[score.scorer] ?? score.scorer] : [])),
    );
    const because = degraded.size === 0 ? '' : ` (${[...degraded].join(', ')})`;
    return ['', `${affected.length} case${affected.length === 1 ? '' : 's'} failing in ${scenario}${because}`];
  });
}
