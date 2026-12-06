import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';
import { fakeAgentCli, type Script } from '../support/fake-agent-cli.ts';
import { fakeClaude } from '../support/fake-claude.ts';
import { judgedProject, judgedSuite } from '../support/judged-suite.ts';

const SUITE = (extra = '') => `
import { caseOf, checks, codeAssessor, defineSuite, failureMode, judgeAssessor, targets } from 'evalkit';

const noTests = failureMode({ id: 'no_tests', title: 'No test file was written' });
const editedSource = failureMode({ id: 'edited_source', title: 'The source was edited' });

export default defineSuite({
  id: 'skill',
  target: targets.headlessAgent({ harness: 'claude', model: 'agent-model', skillDir: 'unit-test', repoDir: 'repo' }),
  failureModes: [noTests, editedSource],
  cases: [
    caseOf({ id: 'add', input: { userMessage: 'test add' }, tags: { testFile: 'tests/add.spec.ts' } }),
    caseOf({ id: 'chat', input: { userMessage: 'hello' } }),
  ],
  assessors: [
    codeAssessor({ name: 'written', failureMode: noTests.id, score: checks.filesWritten((c) => c.tags ? [c.tags.testFile!] : undefined) }),
    codeAssessor({ name: 'untouched', failureMode: editedSource.id, score: checks.filesUnchanged(['src/add.ts']) }),
  ],
  thresholds: { no_tests: { minPassRate: 1, minTrials: 2 }, edited_source: { minPassRate: 1 } },
  ${extra}
});
`;

function project(suite: string, scripts: Record<string, Script> = {}) {
  const cwd = temporaryDirectory();
  mkdirSync(join(cwd, 'unit-test'));
  writeFileSync(join(cwd, 'unit-test/SKILL.md'), 'rules');
  mkdirSync(join(cwd, 'repo/src'), { recursive: true });
  writeFileSync(join(cwd, 'repo/src/add.ts'), 'export const add = 1;\n');
  writeFileSync(join(cwd, 'skill.eval.ts'), suite);
  const agent = fakeAgentCli(scripts);
  const run = (...args: string[]) => harness(['run', 'skill.eval.ts', ...args], { cwd, claudeCommand: agent.command });
  const result = () => {
    const folder = join(cwd, 'results');
    return JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  };
  return { cwd, agent, run, result };
}

const good: Record<string, Script> = { 'test add': { steps: [{ write: 'tests/add.spec.ts', content: 't' }] } };

describe('running a suite file', () => {
  it('REQ-180/184/185: runs each case for each trial and gates each failure mode on its own', () => {
    const { run, agent, result } = project(SUITE(), good);

    const { stdout, status } = run('--trials', '2', '--report', 'console', '--gate');

    expect(stdout).toContain('known failure modes held');
    expect(status).toBe(0);
    expect(agent.invocations()).toHaveLength(4);
    expect(agent.invocations()[0]).toMatchObject({ skills: ['unit-test'], files: ['src'] });
    expect(result().modes).toMatchObject([{ id: 'no_tests', passed: 2, scored: 2 }, { id: 'edited_source', passed: 4, scored: 4 }]);
  });

  it('REQ-212: writes a markdown report with the gate result, for a pull request comment', () => {
    const { run, cwd } = project(SUITE(), good);

    run('--trials', '2', '--gate', '--markdown', 'report.md');

    const report = readFileSync(join(cwd, 'report.md'), 'utf8');
    expect(report).toContain('### Eval results: skill');
    expect(report).toContain('| no_tests | 2 / 2 | 100.0% | 100.0% to 100.0% | 100.0% | ✅ PASS |');
    expect(report).toContain('Gate: ✅ known failure modes held');
  });

  it('REQ-212: the markdown report names what failed and the cases behind it', () => {
    const { run, cwd } = project(SUITE(), { 'test add': { steps: [{ write: 'src/add.ts', content: 'changed' }] } });

    run('--trials', '2', '--gate', '--markdown', 'report.md');

    const report = readFileSync(join(cwd, 'report.md'), 'utf8');
    expect(report).toContain('❌ FAIL: below 100.0%');
    expect(report).toContain('Gate: ❌ no_tests: below 100.0%');
    expect(report).toContain('- add trial 1 untouched: src/add.ts was changed');
  });

  it('REQ-185: names the failure mode that did not hold', () => {
    const { run } = project(SUITE(), { 'test add': { steps: [{ write: 'src/add.ts', content: 'changed' }] } });

    const { stdout, status } = run('--trials', '2', '--gate');

    expect(stdout).toContain('GATE FAILED: no_tests: below 100.0%');
    expect(stdout).toContain('GATE FAILED: edited_source');
    expect(stdout).toContain('✗ add trial 1 untouched: src/add.ts was changed');
    expect(status).toBe(1);
  });

  it('REQ-183: runs the chosen case once by default, and too few trials fail the gate', () => {
    const { run, agent } = project(SUITE(), good);

    const { stdout } = run('--case', 'add', '--gate');

    expect(agent.invocations()).toHaveLength(1);
    expect(stdout).toContain('needs 2 trials, ran 1');
  });

  it('REQ-186: reports a regression against a saved result', () => {
    const { run, cwd, result } = project(SUITE(), good);
    writeFileSync(join(cwd, 'before.json'), JSON.stringify({ suiteId: 'skill', modes: [{ id: 'no_tests', rate: 1 }] }));
    const worse = project(SUITE(), {});
    writeFileSync(join(worse.cwd, 'before.json'), readFileSync(join(cwd, 'before.json')));

    expect(run('--trials', '2', '--baseline', 'before.json', '--gate').status).toBe(0);
    expect(worse.run('--trials', '2', '--baseline', 'before.json', '--gate').stdout).toContain('regression from 100.0%');
    expect(result().suiteId).toBe('skill');
  });

  it.each([
    ["assessors: [codeAssessor({ name: 'x', failureMode: 'nope', score: () => null })],", 'unknown failure mode nope'],
    ["thresholds: { nope: { minPassRate: 1 } },", 'threshold for an unknown failure mode nope'],
    ["cases: [caseOf({ id: 'a', input: { userMessage: 'x' } }), caseOf({ id: 'a', input: { userMessage: 'y' } })],", 'two cases have the id a'],
    ["cases: [caseOf({ id: 'a', input: { userMessage: 'x', simulatedUser: { goal: 'g', facts: [] } } })],", 'case a has a simulated user, but the suite names no simulator'],
    ["simulator: { model: 'm', provider: 'bedrock' }, cases: [caseOf({ id: 'a', input: { userMessage: 'x', earlierTurns: ['y'], simulatedUser: { goal: 'g', facts: [] } } })],", 'case a cannot have both earlierTurns and a simulatedUser'],
    ["simulator: { model: 'm', provider: 'bedrock' }, cases: [caseOf({ id: 'a', input: { userMessage: 'x', simulatedUser: { goal: 'g', facts: [], maxTurns: 0 } } })],", 'case a needs maxTurns of at least 1'],
  ])('REQ-181: refuses a broken suite before calling the agent', (override, message) => {
    const { run, agent } = project(SUITE(override));

    const { stderr, status } = run();

    expect(stderr).toContain(message);
    expect(status).toBe(2);
    expect(agent.invocations()).toHaveLength(0);
  });
});

const JUDGED = (thresholds: string, model = 'judge-model') => `
import { caseOf, defineSuite, failureMode, judgeAssessor, targets } from 'evalkit';
export default defineSuite({
  id: 'judged',
  target: targets.inProcess((input) => 'echo ' + input, { model: 'agent-model' }),
  failureModes: [failureMode({ id: 'rude', title: 'The answer is rude', fail: 'It insults', pass: 'It is polite' })],
  cases: [caseOf({ id: 'a', input: { userMessage: 'hi' } })],
  assessors: [judgeAssessor({ name: 'tone', failureMode: 'rude', model: '${model}' })],
  thresholds: ${thresholds},
});
`;

describe('judge assessors', () => {
  const answering = (answer: string) =>
    fakeClaude({
      kind: 'prints',
      stdout: JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: answer, total_cost_usd: 0.001,
        usage: { input_tokens: 1, output_tokens: 1 } }),
    });
  const running = (suite: string, reply: string, ...args: string[]) => {
    const cwd = temporaryDirectory();
    writeFileSync(join(cwd, 'j.eval.ts'), suite);
    const claude = answering(reply);
    return { ...harness(['run', 'j.eval.ts', ...args], { cwd, claudeCommand: claude.command }), claude };
  };

  it('REQ-187: reports Pass or Fail against the definitions of the failure mode', () => {
    const { stdout, claude } = running(JUDGED('{}'), '{"reasoning":"it insults","answer":"Fail"}');

    expect(stdout).toContain('rude (judge, not validated)');
    expect(stdout).toContain('✗ a trial 1 tone: it insults');
    expect(claude.invocations()[0]!.args.join(' ')).toContain('Fail means: It insults');
  });

  it('REQ-187: does not call the judge for a case it does not apply to', () => {
    const suite = JUDGED('{}').replace("model: 'judge-model' })", "model: 'judge-model', appliesTo: () => false })");

    const { claude, stdout } = running(suite, '');

    expect(claude.invocations()).toHaveLength(0);
    expect(stdout).toContain('0 / 0');
  });

  it('REQ-187: retries an unreadable reply once, then counts an error and not a pass', () => {
    const { stdout, claude } = running(JUDGED('{}'), 'looks fine');

    expect(claude.invocations()).toHaveLength(2);
    expect(stdout).toContain('0 / 1 (1 errored)');
  });

  it.each([
    [JUDGED('{ rude: { minPassRate: 0.9 } }'), 'has not been validated'],
    [JUDGED('{}', 'agent-model'), 'same model as the target'],
  ])('REQ-187: refuses to gate on an unchecked judge', (suite, message) => {
    const { stderr, status, claude } = running(suite, '', '--gate');

    expect(stderr).toContain(message);
    expect(status).toBe(2);
    expect(claude.invocations()).toHaveLength(0);
  });
});

describe('judging a coding agent', () => {
  it('REQ-187: tells the judge when the agent wrote nothing', () => {
    const suite = SUITE("assessors: [judgeAssessor({ name: 'names', failureMode: noTests.id, model: 'judge-model' })], thresholds: {},")
      .replace("title: 'No test file was written'", "title: 'x', fail: 'f', pass: 'p'");
    const { run, agent } = project(suite);

    run('--case', 'add');

    expect(agent.invocations().at(-1)!.prompt).toContain('No file was written.');
  });
});

describe('saved results', () => {
  it('REQ-190: keeps the retrieved contexts', () => {
    const { cwd, evalkit } = judgedProject(judgedSuite({ assessor: 'appliesTo: () => false' }));

    evalkit(['run', 'j.eval.ts']);

    const [file] = readdirSync(join(cwd, 'results'));
    expect(JSON.parse(readFileSync(join(cwd, 'results', file!), 'utf8')).trials[0].contexts).toEqual(['passage for say a']);
  });
});

describe('traces', () => {
  it('REQ-198: keeps the trace and the cost of each trial', () => {
    const { run, result } = project(SUITE(), { 'test add': { steps: [{ tool: 'Read', input: { file_path: 'src/add.ts' }, result: 'code' }] } });

    run('--case', 'add');

    expect(result().trials[0]).toMatchObject({
      costUsd: 0.003,
      trajectory: { steps: [{ type: 'tool_call', tool: 'Read', result: 'code' }] },
    });
  });
});

describe('a coding agent with a shell', () => {
  it('REQ-202: passes the target\'s choice to the agent', () => {
    const { run, agent } = project(SUITE().replace("repoDir: 'repo'", "repoDir: 'repo', shell: 'sandboxed'"), good);

    run('--case', 'add');

    expect(agent.invocations()[0]!.args.join(' ')).toContain('Skill,Bash');
  });
});
