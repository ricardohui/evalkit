import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';
import { fakeClaude } from '../support/fake-claude.ts';

const project = () => {
  const cwd = temporaryDirectory();
  const cases = ['a', 'b', 'c', 'd', 'e', 'f'].map((input) => ({ input, expected: input }));
  const dataset = datasetFile(cases, cwd);
  writeFileSync(join(cwd, 'echo.mjs'), 'export default (input) => input;');
  writeFileSync(join(cwd, 'wrong.mjs'), 'export default () => "?";');
  return { cwd, dataset };
};
const reportOf = (stdout: string) => /report: (.*)/.exec(stdout)![1]!;

describe('gates, variance, comparison and prompts', () => {
  it('REQ-085: pre-merge drops judges, release needs a consensus judge', () => {
    const { cwd, dataset } = project();

    const preMerge = harness(['run', dataset, '--subject', './echo.mjs', '--preset', 'pre-merge', '--scorer', 'exact_match', '--scorer', 'judge'], { cwd });
    const release = harness(['run', dataset, '--subject', './echo.mjs', '--preset', 'release'], { cwd });

    expect(preMerge.status).toBe(0);
    expect(preMerge.stdout).toContain('pre-merge runs deterministic scorers only; left out: judge');
    expect(release.status).toBe(2);
    expect(release.stderr).toContain('releaseJudgeModels');
  });

  it('REQ-085: pre-merge gates against a baseline that was scored with a judge', () => {
    const { cwd, dataset } = project();
    const scores = Object.fromEntries(
      ['Correctness', 'Completeness', 'Clarity', 'Conciseness'].map((name) => [name, { score: 5, reasoning: 'ok' }]),
    );
    const claude = fakeClaude({
      kind: 'prints',
      stdout: JSON.stringify({
        type: 'result', subtype: 'success', is_error: false, result: JSON.stringify({ scores }), total_cost_usd: 0,
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
    });
    const scorers = ['--scorer', 'exact_match', '--scorer', 'judge', '--golden', 'baseline.json'];
    const run = (subject: string, ...extra: string[]) =>
      harness(['run', dataset, '--subject', subject, ...scorers, ...extra], { cwd, claudeCommand: claude.command });
    expect(run('./echo.mjs', '--save-golden').status).toBe(0);

    const unchanged = run('./echo.mjs', '--preset', 'pre-merge');
    const broken = run('./wrong.mjs', '--preset', 'pre-merge');

    expect(unchanged.stdout).not.toContain('GATE FAILED');
    expect(unchanged.status).toBe(0);
    expect(broken.status).toBe(1);
    expect(broken.stdout).toContain('regression against the baseline: fell: pass_rate, exact_match; 6 cases newly failing');
  });

  it('REQ-086: repeats a run and suggests a tolerance', () => {
    const { cwd, dataset } = project();

    const result = harness(['run', dataset, '--subject', './echo.mjs', '--repeat', '3'], { cwd });

    expect(result.stdout).toContain('3 runs: suggested tolerance 0.00');
    expect(result.stdout).toContain('no case flipped');
  });

  it('REQ-087: compares two subjects from their reports', async () => {
    const { cwd, dataset } = project();
    const run = (subject: string) => reportOf(harness(['run', dataset, '--subject', subject], { cwd }).stdout);

    const result = harness(['compare-runs', run('./wrong.mjs'), run('./echo.mjs')], { cwd });

    expect(result.stdout).toContain('winner: B');
    expect(result.stdout).toContain('latency');
  });

  it('REQ-088: runs a registered prompt version', () => {
    const { cwd, dataset } = project();
    writeFileSync(join(cwd, 'prompt.txt'), 'Echo the input.');
    const claude = fakeClaude({ kind: 'answers', byPrompt: {} });
    harness(['prompt', 'register', 'echo', 'prompt.txt', '--version', 'v1', '--author', 'kim', '--changelog', 'first'], { cwd });

    const result = harness(['run', dataset, '--model', 'm', '--system-prompt', 'prompt:echo@v1'], { cwd, claudeCommand: claude.command });

    const saved = JSON.parse(readFileSync(join(cwd, reportOf(result.stdout)), 'utf8'));
    expect(saved.run.promptVersion).toBe('echo@v1');
    expect(saved.run.subject).toContain('Echo the input.');
  });
});
