import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';
import { fakeClaude } from '../support/fake-claude.ts';

const CASES = [
  { input: 'refund policy?', expected: 'thirty days', metadata: { id: 'refund', category: 'policy' }, tags: [] },
  { input: 'hello', metadata: { id: 'hello', category: 'chat' }, tags: ['smoke'] },
  { input: 'shipping policy?', metadata: { id: 'shipping', category: 'policy' }, tags: [] },
];

const SUITE = (reference: string) => `
import { codeAssessor, defineSuite, failureMode, fromDataset, judgeAssessor, targets } from 'evalkit';
const rude = failureMode({ id: 'rude', title: 'The answer is rude', fail: 'It insults', pass: 'It is polite' });
const smoke = failureMode({ id: 'smoke', title: 'Smoke cases ran' });
export default defineSuite({
  id: 'datasets',
  ...(await fromDataset('${reference}')),
  target: targets.subject({ respond: async (input) => ({ ok: true, value: { output: 'echo ' + input } }) }),
  failureModes: [rude, smoke],
  assessors: [
    judgeAssessor({ name: 'tone', failureMode: 'rude', model: 'judge-1', appliesTo: (c) => c.tags?.category === 'policy' }),
    codeAssessor({ name: 'tagged', failureMode: 'smoke', score: ({ case: evalCase }) => evalCase.tags?.smoke === 'true' ? { passed: true, reason: 'smoke' } : undefined }),
  ],
});
`;

function project(reference: string) {
  const cwd = temporaryDirectory();
  mkdirSync(join(cwd, 'src'));
  writeFileSync(join(cwd, 'cases.json'), JSON.stringify(CASES));
  writeFileSync(join(cwd, 'datasets.eval.ts'), SUITE(reference));
  const claude = fakeClaude({ kind: 'judges', failsOn: 'rude' });
  const register = (label: string) =>
    harness(['dataset', 'register', 'cases.json', '--name', 'support', '--version', label, '--changelog', `made ${label}`], { cwd });
  const run = () => harness(['run', 'datasets.eval.ts'], { cwd, claudeCommand: claude.command });
  const result = () => {
    const folder = join(cwd, 'results');
    return JSON.parse(readFileSync(join(folder, readdirSync(folder).sort().at(-1)!), 'utf8'));
  };
  return { register, run, result, claude, cwd };
}

describe('REQ-225: a suite takes its cases from a registered dataset version', () => {
  it('runs the cases of that version, with their category and tags available to the assessors', () => {
    const { register, run, result, claude } = project('support@v1');
    register('v1');

    const { status } = run();

    expect(status).toBe(0);
    expect(result().cases).toBe(3);
    expect(claude.invocations()).toHaveLength(2);
    expect(result().modes).toMatchObject([{ id: 'rude', scored: 2 }, { id: 'smoke', scored: 1 }]);
  });

  it('records which version it ran, and takes the latest when none is named', () => {
    const { register, run, result } = project('support');
    register('v1');
    register('v2');

    run();

    expect(result().dataset).toBe('support@v2');
  });

  it('shows the dataset version in the experiments list', () => {
    const { register, run, cwd } = project('support@v1');
    register('v1');
    run();

    expect(harness(['experiments'], { cwd }).stdout).toContain('dataset support@v1');
  });

  it('stops with a message when the version is not registered', () => {
    const { register, run } = project('support@v9');
    register('v1');

    const { status, stderr } = run();

    expect(status).toBe(2);
    expect(stderr).toContain('dataset support has no version v9');
  });
});
