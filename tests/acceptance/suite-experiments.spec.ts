import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fakeClaude } from '../support/fake-claude.ts';
import { harness } from '../support/cli.ts';
import { judgedProject, judgedSuite } from '../support/judged-suite.ts';

function project() {
  const built = judgedProject(judgedSuite({ caseIds: ['a', 'b'] }));
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const run = (...args: string[]) => built.evalkit(['run', 'j.eval.ts', ...args], { claudeCommand: claude.command });
  const experiments = () => harness(['experiments'], { cwd: built.cwd });
  return { ...built, run, experiments };
}

describe('REQ-223: suite runs are kept as experiments', () => {
  it('records every run with its description, target and the pass rate of each failure mode', () => {
    const { run, experiments } = project();

    run('--experiment', 'polite tone v1');
    run();

    const lines = experiments().stdout.split('\n').filter((line) => line.includes('judged'));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/judged +polite tone v1 +subject .*rude 100\.0% \(2\/2\)/);
    expect(lines[1]).toMatch(/judged +subject .*rude 100\.0% \(2\/2\)/);
    expect(lines[1]).not.toContain('polite tone v1');
  });

  it('keeps the log where the config says', () => {
    const { run, cwd } = project();

    run();

    expect(existsSync(join(cwd, 'suite-experiments.json'))).toBe(true);
  });

  it('says there are none yet when nothing has run', () => {
    expect(project().experiments().stdout).toContain('no experiments yet');
  });
});

describe('REQ-224: the dashboard shows suite runs', () => {
  it('draws the suite experiments, and does not call saved suite results broken reports', () => {
    const { run, cwd } = project();
    run('--experiment', 'polite tone v1');

    const { stdout, status } = harness(['dashboard', '--out', 'board.html'], { cwd });

    expect(status).toBe(0);
    expect(stdout).not.toContain('were not reports');
    const html = readFileSync(join(cwd, 'board.html'), 'utf8');
    expect(html).toContain('judged');
    expect(html).toContain('polite tone v1');
    expect(html).toContain('100.0%');
  });
});
