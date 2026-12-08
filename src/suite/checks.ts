// Ready-made checks. They reuse the Scorers, so a check and the scorer it wraps judge alike.
import { runNodeTests } from '../sandbox/node-tests.ts';
import { toolCorrectness } from '../scorers/agent.ts';
import type { Scorer } from '../scorers/base.ts';
import { contains } from '../scorers/deterministic.ts';
import { fileContains, filesExist, filesUnchanged, skillTrigger, testRules, testsPass } from '../scorers/workspace.ts';
import type { Check, SuiteCase } from './define.ts';

// A setting is the same for every case, or read from the case.
export type PerCase<Value> = Value | ((evalCase: SuiteCase) => Value | undefined);

function using<Value>(
  scorer: Scorer,
  setting: PerCase<Value>,
  describe: (value: Value) => { metadata?: Record<string, unknown>; expected?: string },
): Check {
  return async ({ record, case: evalCase }) => {
    const value = typeof setting === 'function' ? (setting as (c: SuiteCase) => Value | undefined)(evalCase) : setting;
    if (value === undefined) return null;
    const { metadata = {}, expected } = describe(value);
    const score = await scorer.score({
      input: evalCase.input.userMessage,
      output: record.output.text,
      expected,
      metadata: { files: record.startingFiles, ...metadata },
      ...(record.trajectory ? { trajectory: record.trajectory } : {}),
      ...(record.files ? { files: record.files } : {}),
      ...(record.contexts ? { contexts: record.contexts } : {}),
      ...(record.skillLoaded === undefined ? {} : { skillLoaded: record.skillLoaded }),
    });
    if (score.kind === 'not-applicable') return null;
    if (score.kind === 'error') throw new Error(score.reason);
    return { passed: score.passed, reason: score.reason };
  };
}

// Any Scorer as a check, for those without a ready-made one below.
export const fromScorer = (
  scorer: Scorer,
  settings: PerCase<{ metadata?: Record<string, unknown>; expected?: string }> = {},
): Check => using(scorer, settings, (value) => value);

const goalReached: Check = ({ record }) => {
  if (!record.conversation) return null;
  const { turns, endedBy } = record.conversation;
  return endedBy === 'goal_met'
    ? { passed: true, reason: `the user reached the goal in ${turns} turns` }
    : { passed: false, reason: `the user had not reached the goal after ${turns} turns` };
};

export const checks = {
  goalReached: () => goalReached,
  skillLoaded: (expected: PerCase<boolean> = true) =>
    using(skillTrigger(), expected, (value) => ({ metadata: { skill_expected: value } })),
  filesWritten: (paths: PerCase<readonly string[]>) =>
    using(filesExist(), paths, (value) => ({ metadata: { expected_files: value } })),
  filesUnchanged: (paths: PerCase<readonly string[]>) =>
    using(filesUnchanged(), paths, (value) => ({ metadata: { unchanged: value } })),
  fileContains: (wanted: PerCase<Readonly<Record<string, readonly string[]>>>) =>
    using(fileContains(), wanted, (value) => ({ metadata: { file_contains: value } })),
  testRules: (path: PerCase<string>) => using(testRules(), path, (value) => ({ metadata: { test_file: value } })),
  // Runs code the agent wrote; see src/sandbox/node-tests.ts for what that is limited to.
  testsPass: (path: PerCase<string>) =>
    using(testsPass(runNodeTests), path, (value) => ({ metadata: { test_file: value } })),
  outputContains: (text: PerCase<string>) => using(contains(), text, (value) => ({ expected: value })),
  toolsCalled: (tools: PerCase<readonly string[]>) =>
    using(toolCorrectness(), tools, (value) => ({ metadata: { expected_tools: value } })),
};
