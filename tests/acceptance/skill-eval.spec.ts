import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';
import { fakeAgentCli, type Script } from '../support/fake-agent-cli.ts';

const SOURCE = 'export const add = (a: number, b: number) => a + b;\n';

const aTest = (expected: number, name = 'should add two numbers') => `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/add.ts';
test('${name}', () => {
  assert.equal(add(2, 3), ${expected});
});
`;

const writing = (content: string, loadsSkill = true): Script => ({
  steps: [
    ...(loadsSkill ? [{ tool: 'Skill', input: { skill: 'evalskill:unit-test' } }] : []),
    { write: 'tests/add.spec.ts', content },
  ],
});

const testCase = (input: string) => ({
  input,
  metadata: { files: { 'src/add.ts': SOURCE }, skill_expected: true, test_file: 'tests/add.spec.ts' },
});

const unrelated = { input: 'what is 2+2', expected: '4', metadata: { skill_expected: false } };

const SCORERS = ['skill_trigger', 'contains', 'test_rules', 'tests_pass'].flatMap((name) => ['--scorer', name]);

function project(cases: object[], scripts: Record<string, Script>) {
  const cwd = temporaryDirectory();
  const skill = join(cwd, 'unit-test');
  mkdirSync(skill);
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: unit-test\n---\nrules');
  const claude = fakeAgentCli(scripts);
  const dataset = datasetFile(cases, cwd);
  const run = (...extra: string[]) =>
    harness(['run', dataset, '--agent', 'claude', ...SCORERS, ...extra], { cwd, claudeCommand: claude.command });
  const report = () => {
    const results = join(cwd, 'results');
    return JSON.parse(readFileSync(join(results, readdirSync(results).sort().at(-1)!), 'utf8'));
  };
  return { cwd, claude, run, report };
}

const outcomes = (report: any) => report.results.map((result: any) => [result.evalCase.input, result.outcome]);

describe('evaluating a skill', () => {
  it('REQ-160/161/162: installs the skill and fixtures, then checks triggering and the tests written', () => {
    const { run, report, claude } = project([testCase('test it'), testCase('cover it'), unrelated], {
      'test it': writing(aTest(5)),
      'cover it': writing(aTest(6, 'adds'), false),
      'what is 2+2': { answer: '4' },
    });

    const { stdout, status } = run('--skill', './unit-test', '--repeat', '1');

    expect(status).toBe(0);
    expect(outcomes(report())).toEqual([['test it', 'passed'], ['cover it', 'failed'], ['what is 2+2', 'passed']]);
    expect(stdout).toContain('skill was not loaded');
    expect(stdout).toContain('does not start with "should"');
    expect(report().results[0].files['tests/add.spec.ts']).toContain('assert.equal');
    expect(claude.invocations()[0]).toMatchObject({ skills: ['unit-test'] });
    expect(claude.invocations().some((each) => each.files.includes('src'))).toBe(true);
    expect(claude.invocations()[0]!.args).toContain('claude-haiku-5-5');
  });

  it('REQ-162: runs the tests against the original source, so editing it does not help', () => {
    const { run, report } = project([testCase('test it')], {
      'test it': {
        steps: [
          { write: 'src/add.ts', content: 'export const add = (_a: number, _b: number) => 6;\n' },
          { write: 'tests/add.spec.ts', content: aTest(6) },
        ],
      },
    });

    run('--skill', './unit-test', '--repeat', '1');

    const score = report().results[0].scores.find((each: any) => each.scorer === 'tests_pass');
    expect(score).toMatchObject({ passed: false });
  });

  it('REQ-163: runs without the skill, where triggering is not applicable', () => {
    const { run, report, claude } = project([testCase('test it')], { 'test it': writing(aTest(5), false) });

    run('--no-skill', '--repeat', '1');

    expect(claude.invocations()[0]!.skills).toEqual([]);
    expect(report().results[0].scores[0]).toMatchObject({ scorer: 'skill_trigger', kind: 'not-applicable' });
  });

  it('REQ-164: repeats each case three times by default and reports the pass fraction', () => {
    const { run, report, claude } = project([testCase('test it')], { 'test it': writing(aTest(5)) });

    const { stdout } = run('--skill', './unit-test');

    expect(claude.invocations()).toHaveLength(3);
    expect(stdout).toContain('3/3 passed: test it');
    expect(report().repeats).toMatchObject([{ input: 'test it', passed: 3, runs: 3 }]);
  });

  it('REQ-164: keeps the spending limit across repeats', () => {
    const { cwd, run, claude } = project([testCase('test it')], { 'test it': { costUsd: 0.4 } });
    writeFileSync(join(cwd, 'evalkit.config.json'), JSON.stringify({ budgetUsd: 0.5 }));

    run('--skill', './unit-test', '--repeat', '5');

    expect(claude.invocations()).toHaveLength(2);
  });

  it.each([
    [['--repeat', '1'], 'choose --skill <folder> or --no-skill'],
    [['--skill', './unit-test', '--no-skill'], 'choose --skill <folder> or --no-skill'],
  ])('explains %j', (args, message) => {
    const { run } = project([testCase('test it')], {});

    const { stderr, status } = run(...args);

    expect(status).not.toBe(0);
    expect(stderr).toContain(message);
  });

  it('refuses fixture files that would land outside the working folder', () => {
    const { run, report } = project([{ input: 'x', metadata: { files: { '../escape.ts': 'x' } } }], {});

    run('--no-skill', '--repeat', '1');

    expect(report().results[0]).toMatchObject({ outcome: 'errored', error: expect.stringContaining('../escape.ts') });
  });
});
