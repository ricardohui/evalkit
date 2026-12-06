import type { ModeGate, ModeResult } from './aggregate.ts';
import type { Threshold } from './define.ts';
import type { PreparedJudge, SuiteResult } from './run.ts';

const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;

function table(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  const line = (row: readonly string[]) => `| ${row.map((cell, column) => cell.padEnd(widths[column]!)).join(' | ')} |`;
  return [line(rows[0]!), `|${widths.map((width) => '-'.repeat(width + 2)).join('|')}|`, ...rows.slice(1).map(line)];
}

export function consoleReport(
  result: SuiteResult,
  gates: ReadonlyMap<string, ModeGate>,
  thresholds: Readonly<Record<string, Threshold>>,
  judges: ReadonlyMap<string, PreparedJudge>,
): string[] {
  const standingOf = (mode: ModeResult) => {
    if (mode.kind !== 'judge') return mode.id;
    const mayNot = judges.get(mode.id)?.standing.problem !== undefined;
    if (mode.observedRate === undefined) return `${mode.id} (judge, ${mayNot ? 'not validated' : 'validated'})`;
    return `${mode.id} (judge, corrected${mayNot ? ', may not gate' : ''})`;
  };
  const rateOf = ({ rate, observedRate }: ModeResult) => {
    if (rate === null) return 'n/a';
    return observedRate === undefined ? percent(rate) : `${percent(rate)} (observed ${percent(observedRate)})`;
  };
  const row = (mode: ModeResult) => {
    const gate = gates.get(mode.id)!;
    return [
      standingOf(mode),
      `${mode.passed} / ${mode.scored}${mode.errors ? ` (${mode.errors} errored)` : ''}`,
      rateOf(mode),
      mode.interval ? `${percent(mode.interval.low)} to ${percent(mode.interval.high)}` : 'n/a',
      thresholds[mode.id] ? percent(thresholds[mode.id]!.minPassRate) : '-',
      gate.reason ? `${gate.status}: ${gate.reason}` : gate.status,
    ];
  };
  const marks = { pass: '✓', fail: '✗', error: '!', not_applicable: '-' } as const;
  return [
    `Suite: ${result.suiteId}`,
    `Target: ${result.target.label}`,
    ...(result.target.model ? [`Model: ${result.target.model}`] : []),
    `Cases: ${result.cases}`,
    `Trials per case: ${result.trialsPerCase}`,
    `Cost: $${result.costUsd.toFixed(4)}`,
    '',
    'Failure mode results',
    ...table([['failure mode', 'passed', 'pass rate', '95% interval', 'threshold', 'gate'], ...result.modes.map(row)]),
    '',
    'Case results',
    ...result.trials.flatMap((trial) =>
      trial.judgements
        .filter((each) => each.outcome !== 'not_applicable')
        .map(({ assessor, outcome, reason }) =>
          `${marks[outcome]} ${trial.caseId} trial ${trial.trial} ${assessor}${outcome === 'pass' ? '' : `: ${reason.replace(/\s+/g, ' ').slice(0, 200)}`}`)),
    ...(result.skippedForBudget ? [`${result.skippedForBudget} trials were not run: the budget is spent`] : []),
  ];
}

const gateMark = (status: string) => (status === 'FAIL' ? '❌' : status === 'PASS' ? '✅' : '➖');

const MAX_LISTED_FAILURES = 50;

// For a pull request comment: the same figures as the console report, as markdown.
export function markdownReport(
  result: SuiteResult,
  gates: ReadonlyMap<string, ModeGate>,
  thresholds: Readonly<Record<string, Threshold>>,
  verdict: { readonly checked: boolean; readonly problems: readonly string[] },
): string {
  const rows = result.modes.map((mode) => {
    const gate = gates.get(mode.id)!;
    const interval = mode.interval ? `${percent(mode.interval.low)} to ${percent(mode.interval.high)}` : 'n/a';
    const threshold = thresholds[mode.id] ? percent(thresholds[mode.id]!.minPassRate) : '-';
    const standing = gate.reason ? `${gate.status}: ${gate.reason}` : gate.status;
    return `| ${mode.id} | ${mode.passed} / ${mode.scored} | ${mode.rate === null ? 'n/a' : percent(mode.rate)} | ${interval} | ${threshold} | ${gateMark(gate.status)} ${standing} |`;
  });
  const failures = result.trials.flatMap((trial) =>
    trial.judgements
      .filter(({ outcome }) => outcome === 'fail' || outcome === 'error')
      .map(({ assessor, reason }) => `- ${trial.caseId} trial ${trial.trial} ${assessor}: ${reason.replace(/\s+/g, ' ').slice(0, 200)}`));
  const gate = !verdict.checked
    ? []
    : [verdict.problems.length ? `Gate: ❌ ${verdict.problems.join('; ')}` : 'Gate: ✅ known failure modes held', ''];
  const listed = failures.length === 0
    ? []
    : [
        '<details><summary>Failed checks</summary>',
        '',
        ...failures.slice(0, MAX_LISTED_FAILURES),
        ...(failures.length > MAX_LISTED_FAILURES ? [`- and ${failures.length - MAX_LISTED_FAILURES} more`] : []),
        '',
        '</details>',
        '',
      ];
  const model = result.target.model ? ` (${result.target.model})` : '';
  return [
    `### Eval results: ${result.suiteId}`,
    '',
    `${result.cases} cases x ${result.trialsPerCase} trials on ${result.target.label}${model}. Cost: $${result.costUsd.toFixed(4)}.`,
    '',
    '| failure mode | passed | pass rate | 95% interval | threshold | gate |',
    '|---|---|---|---|---|---|',
    ...rows,
    '',
    ...gate,
    ...listed,
  ].join('\n');
}
