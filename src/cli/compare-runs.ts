import { loadBaseline } from '../ci/baseline.ts';
import { compareSubjects } from '../ci/subject-comparison.ts';
import { failure, success, type Result } from '../result.ts';
import { checksum } from '../runners/case-id.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const COMPARE_RUNS_USAGE = 'usage: evalkit compare-runs <reportA.json> <reportB.json>';

const PREVIEW = 80;

export async function compareRunsCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const [first, second] = args;
  if (first === undefined || second === undefined) return failure(COMPARE_RUNS_USAGE);
  const a = await loadBaseline(first);
  if (!a.ok) return a;
  const b = await loadBaseline(second);
  if (!b.ok) return b;
  if (a.value.run.datasetChecksum !== b.value.run.datasetChecksum) {
    return failure('the two reports were made from different datasets or versions');
  }
  const { passRate, latencyMs, scorers, flips, fractions, winner } = compareSubjects(a.value, b.value);
  const number = (value: number | null) => (value === null ? 'n/a' : value.toFixed(2));
  const short = (text: string) => text.slice(0, PREVIEW).replace(/\s+/g, ' ');
  const output = [
    `A: ${first}`,
    `B: ${second}`,
    `pass rate: A ${number(passRate.a)}, B ${number(passRate.b)}`,
    ...scorers.map(({ metric, a, b }) => `${metric}: A ${number(a)}, B ${number(b)}`),
    `latency: A ${latencyMs.a.toFixed(0)} ms, B ${latencyMs.b.toFixed(0)} ms`,
    ...fractions.map(({ input, a, b }) => `A ${a}, B ${b}: ${short(input)}`),
    ...flips.map((flip) => `only ${flip.passes} passes: ${short(flip.input)}\n  A: ${short(flip.outputA)}\n  B: ${short(flip.outputB)}`),
    winner ? `winner: ${winner}` : 'no winner: fewer than 3 cases flipped in net',
  ].join('\n');
  return success({ output, exitCode: EXIT_PASSED });
}
