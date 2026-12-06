import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { temporaryDirectory } from './cli.ts';
import { aLabel } from './labels.ts';

// Answers echo the case, so a label and a verdict can be predicted from the case id.
export const judgedSuite = ({ caseIds = ['a'], model = 'judge-model-1', assessor = '', fail = 'It insults', thresholds = '{}' } = {}) => `
import { caseOf, defineSuite, failureMode, judgeAssessor, targets } from 'evalkit';
export default defineSuite({
  id: 'judged',
  target: targets.subject({ respond: async (input) => ({ ok: true, value: { output: 'echo ' + input, contexts: ['passage for ' + input] } }) }, { model: 'agent-model-1' }),
  failureModes: [failureMode({ id: 'rude', title: 'The answer is rude', fail: '${fail}', pass: 'It is polite' })],
  cases: ${JSON.stringify(caseIds)}.map((id) => caseOf({ id, input: { userMessage: 'say ' + id }, reference: 'ref ' + id })),
  assessors: [judgeAssessor({ name: 'tone', failureMode: 'rude', model: '${model}', ${assessor} })],
  thresholds: ${thresholds},
});
`;

export function judgedProject(suite: string = judgedSuite()) {
  const cwd = temporaryDirectory();
  mkdirSync(join(cwd, 'results'));
  writeFileSync(join(cwd, 'j.eval.ts'), suite);
  const evalkit = (args: string[], options: { input?: string; claudeCommand?: string } = {}) =>
    spawnSync(process.execPath, [resolve('src/cli/main.ts'), ...args], {
      encoding: 'utf8',
      cwd,
      input: options.input ?? '',
      env: { ...process.env, HARNESS_CLAUDE_COMMAND: options.claudeCommand ?? '/nowhere/claude' },
    });
  const lines = (file: string) =>
    readFileSync(join(cwd, 'judges/judged', file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  return { cwd, evalkit, lines };
}

export const savedResult = (cwd: string, trials: { caseId: string; trial?: number; output: string; contexts?: string[] }[]) => {
  writeFileSync(
    join(cwd, 'results/run.json'),
    JSON.stringify({ suiteId: 'judged', startedAt: '2026-12-04T00:00:00.000Z', trials: trials.map((each) => ({ trial: 1, ...each })) }),
  );
  return 'results/run.json';
};

export const caseIds = (count: number) => Array.from({ length: count }, (_, index) => `c${index}`);

// Every second case was labelled Fail. A judge that fails "rude" answers agrees, except on `mistaken` Passes.
export function labelled(cwd: string, count: number, { mistaken = 0 } = {}) {
  mkdirSync(join(cwd, 'judges/judged'), { recursive: true });
  const rows = caseIds(count).map((caseId, index) => {
    const verdict = index % 2 ? ('fail' as const) : ('pass' as const);
    const rude = verdict === 'fail' || index / 2 < mistaken;
    return {
      record: { recordId: `r/${caseId}/1`, caseId, request: `say ${caseId}`, output: `${rude ? 'rude' : 'kind'} ${caseId}` },
      label: aLabel({ recordId: `r/${caseId}/1`, verdict }),
    };
  });
  const write = (kind: string, lines: object[]) =>
    writeFileSync(join(cwd, 'judges/judged', `rude.${kind}.jsonl`), lines.map((each) => `${JSON.stringify(each)}\n`).join(''));
  write('records', rows.map((each) => each.record));
  write('labels', rows.map((each) => each.label));
}
