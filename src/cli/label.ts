import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { failure, success, type Result } from '../result.ts';
import type { FailureMode, Suite, SuiteCase } from '../suite/define.ts';
import { loadSuite } from '../suite/load.ts';
import { readResult, recordIdOf } from '../suite/review/results.ts';
import { filesText, shown, type Evidence } from '../suite/validation/evidence.ts';
import {
  appendLine, currentLabels, judgeFiles, readEvidence, readLabels, VERDICTS, type JudgeFiles, type LabelEvent,
} from '../suite/validation/labels.ts';
import { judgedMode } from './judged-mode.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const LABEL_USAGE =
  'usage: evalkit label <file.eval.ts> --mode <id> --from <result.json>... --annotator <name> [--redo <recordId>]';

const TOOL = { name: 'evalkit label', version: '1' };

async function evidenceIn(path: string, suite: Suite, applies: (evalCase: SuiteCase) => boolean): Promise<Result<Evidence[], string>> {
  const result = await readResult(path, suite.id);
  if (!result.ok) return result;
  return success(result.value.trials.flatMap((trial) => {
    const { caseId, output, contexts, files } = trial;
    const evalCase = suite.cases.find((each) => each.id === caseId);
    if (output === undefined || !evalCase || !applies(evalCase)) return [];
    const record = { output: { text: output }, ...(contexts ? { contexts } : {}), ...(files ? { files } : {}) };
    return [{ recordId: recordIdOf(result.value, trial), caseId, ...shown(record, evalCase) }];
  }));
}

const screen = (record: Evidence, position: string) =>
  [
    `\n${position} record ${record.recordId}`,
    `REQUEST:\n${record.request}`,
    ...(record.reference === undefined ? [] : [`REFERENCE:\n${record.reference}`]),
    ...(record.contexts ? [`PASSAGES:\n${record.contexts.join('\n')}`] : []),
    `ANSWER:\n${record.output}`,
    ...(record.files ? [`FILES:\n${filesText(record.files)}`] : []),
    '',
  ].join('\n');

export async function labelCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  let options;
  try {
    const text = { type: 'string' } as const;
    options = parseArgs({
      args,
      allowPositionals: true,
      options: { mode: text, from: { type: 'string', multiple: true }, annotator: text, redo: text },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${LABEL_USAGE}`);
  }
  const { positionals: [path], values: { mode: modeId, from, annotator, redo } } = options;
  if (!path || !modeId || !from || !annotator) return failure(LABEL_USAGE);
  const loaded = await loadSuite(path);
  if (!loaded.ok) return loaded;
  const { suite, folder } = loaded.value;
  const judged = judgedMode(suite, modeId);
  if (!judged.ok) return judged;
  const { mode, assessor } = judged.value;

  const found: Evidence[] = [];
  for (const file of from) {
    const evidence = await evidenceIn(file, suite, assessor.appliesTo ?? (() => true));
    if (!evidence.ok) return evidence;
    found.push(...evidence.value);
  }
  return session(judgeFiles(folder, suite.id, mode.id), mode, found, annotator, redo);
}

async function session(
  files: JudgeFiles,
  mode: FailureMode,
  found: readonly Evidence[],
  annotator: string,
  redo: string | undefined,
): Promise<Result<CommandOutcome, string>> {
  const events = await readLabels(files.labels);
  if (!events.ok) return events;
  const records = await readEvidence(files.records);
  if (!records.ok) return records;
  const stored = new Set(records.value.map((each) => each.recordId));
  const mine = new Map(currentLabels(events.value)
    .filter((each) => each.annotator === annotator)
    .map((each) => [each.recordId, each.labelId]));

  const pending = redo === undefined
    ? found.filter((each) => !mine.has(each.recordId))
    : found.filter((each) => each.recordId === redo);
  if (redo !== undefined && pending.length === 0) return failure(`no record ${redo} in those results`);

  process.stdout.write(`${mode.id}: ${mode.title}\nFail means: ${mode.fail}\nPass means: ${mode.pass}\n`);
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const ask = async (question: string) => {
    process.stdout.write(question);
    const next = await lines.next();
    return next.done ? undefined : next.value.trim();
  };

  let saved = 0;
  for (const [index, record] of pending.entries()) {
    process.stdout.write(screen(record, `[${index + 1}/${pending.length}]`));
    let answer = await ask('p pass, f fail, d defer, s skip, q quit: ');
    while (answer !== undefined && !/^[pfdsq]$/.test(answer)) answer = await ask('enter p, f, d, s or q: ');
    if (answer === undefined || answer === 'q') break;
    if (answer === 's') continue;
    const note = (await ask('note (optional): ')) ?? '';
    const previous = mine.get(record.recordId);
    const event: LabelEvent = {
      schema: 'evalkit.label/v1',
      labelId: randomUUID(),
      itemId: record.recordId,
      recordId: record.recordId,
      task: 'gold',
      failureMode: mode.id,
      verdict: VERDICTS['pfd'.indexOf(answer)]!,
      note,
      annotator,
      aiAssisted: false,
      tool: TOOL,
      ...(previous === undefined ? {} : { supersedes: previous }),
      createdAt: new Date().toISOString(),
    };
    // The output is stored first, so no label can point at something that is gone.
    if (!stored.has(record.recordId)) await appendLine(files.records, record);
    stored.add(record.recordId);
    await appendLine(files.labels, event);
    saved++;
  }
  process.stdin.destroy();
  return success({ output: `\n${saved} labels saved in ${files.labels}`, exitCode: EXIT_PASSED });
}
