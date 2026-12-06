import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { failure, success, type Result } from '../result.ts';
import { loadSuite } from '../suite/load.ts';
import { checkReview, readQueue } from '../suite/review/files.ts';
import type { ReviewItem } from '../suite/review/protocol.ts';
import { reviewQueue } from '../suite/review/queue.ts';
import { readResult, type SavedResult } from '../suite/review/results.ts';
import { labelProblem } from '../suite/review/rules.ts';
import { serveReview } from '../suite/review/server.ts';
import { evidenceOf } from '../suite/review/evidence.ts';
import {
  appendLine, judgeFiles, readEvidence, readLabels, type LabelEvent,
} from '../suite/validation/labels.ts';
import { judgedMode } from './judged-mode.ts';
import { EXIT_FAILED_CHECK, EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const REVIEW_USAGE = [
  'usage: evalkit review export <file.eval.ts> --task open_coding|gold [--mode <id>] [--select failures|all] --from <result.json>...',
  '       evalkit review serve <queue.jsonl> --annotator <name> [--port <n>]',
  '       evalkit review check <queue.jsonl> [labels.jsonl]...',
  '       evalkit labels ingest <file.eval.ts> --queue <queue.jsonl> <labels.jsonl>...',
].join('\n');

const DEFAULT_PORT = 4173;

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

function parsed(args: string[]) {
  try {
    const text = { type: 'string' } as const;
    return success(parseArgs({
      args,
      allowPositionals: true,
      options: { task: text, select: text, mode: text, from: { type: 'string', multiple: true }, annotator: text, port: text, queue: text },
    }));
  } catch (error) {
    return failure(`${(error as Error).message}\n${REVIEW_USAGE}`);
  }
}

export async function reviewCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const options = parsed(args);
  if (!options.ok) return options;
  const { values, positionals: [action, path, ...rest] } = options.value;
  if (action === 'export' && path) return exportQueue(path, values);
  if (action === 'serve' && path && values.annotator) return serve(path, values.annotator, values.port);
  if (action === 'check' && path) return check(path, rest);
  return failure(REVIEW_USAGE);
}

async function check(queuePath: string, labelPaths: readonly string[]): Promise<Result<CommandOutcome, string>> {
  const { items, labels, problems } = await checkReview(queuePath, labelPaths);
  if (problems.length) return success({ output: problems.join('\n'), exitCode: EXIT_FAILED_CHECK });
  return done(`${items.length} items and ${labels.length} labels follow the protocol`);
}

export async function labelsCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  const options = parsed(args);
  if (!options.ok) return options;
  const { values: { queue }, positionals: [action, path, ...files] } = options.value;
  if (action !== 'ingest' || !path || !queue || files.length === 0) return failure(REVIEW_USAGE);
  return ingest(path, queue, files);
}

async function exportQueue(
  path: string,
  { task, mode: modeId, from, select }: { task?: string; mode?: string; from?: string[]; select?: string },
): Promise<Result<CommandOutcome, string>> {
  if ((task !== 'open_coding' && task !== 'gold') || !from) return failure(REVIEW_USAGE);
  if ((task === 'gold') !== (modeId !== undefined)) return failure(`a gold queue needs --mode, and only a gold queue takes it\n${REVIEW_USAGE}`);
  if (select !== undefined && select !== 'failures' && select !== 'all') return failure(REVIEW_USAGE);
  if (task === 'gold' && select === 'failures') return failure('a gold queue takes every trace, or the judge would be measured on a biased set');
  const loaded = await loadSuite(path);
  if (!loaded.ok) return loaded;
  const { suite, folder } = loaded.value;
  const judged = modeId === undefined ? undefined : judgedMode(suite, modeId);
  if (judged && !judged.ok) return judged;

  const results: SavedResult[] = [];
  for (const file of from) {
    const result = await readResult(file, suite.id);
    if (!result.ok) return result;
    results.push(result.value);
  }
  const queueId = `${task}${modeId ? `-${modeId}` : ''}-${new Date().toISOString().replaceAll(':', '-')}`;
  const { skillDir } = suite.target;
  const skill = skillDir === undefined ? undefined : await readFile(join(resolve(folder, skillDir), 'SKILL.md'), 'utf8');
  const { items, leftOut } = reviewQueue({
    select: task === 'gold' ? 'all' : (select ?? 'failures'),
    queueId,
    task,
    cases: suite.cases,
    results,
    ...(skill === undefined ? {} : { skill }),
    ...(judged ? { mode: judged.value.mode, ...(judged.value.assessor.appliesTo ? { appliesTo: judged.value.assessor.appliesTo } : {}) } : {}),
  });
  if (items.length === 0) return failure('those results hold nothing to review');
  const queuePath = join(folder, 'reviews', suite.id, queueId, 'queue.jsonl');
  await mkdir(dirname(queuePath), { recursive: true });
  await writeFile(queuePath, items.map((item) => `${JSON.stringify(item)}\n`).join(''));
  const omitted = leftOut ? ` (${leftOut} passing traces left out; --select all keeps them)` : '';
  return done(`${items.length} items in ${queuePath}${omitted}\nreview them with: evalkit review serve ${queuePath} --annotator <you>`);
}

async function serve(queuePath: string, annotator: string, port: string | undefined): Promise<Result<CommandOutcome, string>> {
  const wanted = Number(port ?? DEFAULT_PORT);
  if (!Number.isInteger(wanted) || wanted < 0) return failure(`--port must be a whole number\n${REVIEW_USAGE}`);
  const items = await readQueue(queuePath);
  if (!items.ok) return items;
  const labelsPath = join(dirname(queuePath), 'labels.jsonl');
  const url = await serveReview({ items: items.value, labelsPath, annotator, port: wanted });
  if (!url.ok) return url;
  // The server keeps the process alive until it is interrupted.
  return done([
    `reviewing ${items.value.length} items at ${url.value}`,
    `labels are saved to ${labelsPath}`,
    `when finished, press Ctrl-C, then: evalkit labels ingest <file.eval.ts> --queue ${queuePath} ${labelsPath}`,
  ].join('\n'));
}

async function ingest(suitePath: string, queuePath: string, files: readonly string[]): Promise<Result<CommandOutcome, string>> {
  const loaded = await loadSuite(suitePath);
  if (!loaded.ok) return loaded;
  const { suite, folder } = loaded.value;
  const queue = await readQueue(queuePath);
  if (!queue.ok) return queue;
  const items = new Map(queue.value.map((item) => [item.itemId, item]));

  const openLabels = join(folder, 'reviews', suite.id, 'labels.jsonl');
  const labelsFor = (event: LabelEvent) =>
    event.task === 'gold' ? judgeFiles(folder, suite.id, event.failureMode!).labels : openLabels;
  const mode = queue.value[0]?.failureModes[0]?.id;
  const stored = await readLabels(queue.value[0]?.task === 'gold' && mode ? judgeFiles(folder, suite.id, mode).labels : openLabels);
  if (!stored.ok) return stored;

  // Every file is checked before anything is written.
  const accepted: LabelEvent[] = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => undefined);
    if (text === undefined) return failure(`cannot read ${file}`);
    const events = await readLabels(file);
    if (!events.ok) return events;
    const lineNumbers = text.split('\n').flatMap((line, index) => (line.trim() ? [index + 1] : []));
    for (const [index, event] of events.value.entries()) {
      const problem = labelProblem(event, {
        items,
        earlier: [...stored.value, ...accepted],
        failureModes: suite.failureModes.map((each) => each.id),
      });
      if (problem) return failure(`${file} line ${lineNumbers[index]}: ${problem}`);
      if (![...stored.value, ...accepted].some((each) => each.labelId === event.labelId)) accepted.push(event);
    }
  }

  for (const event of accepted) {
    if (event.task === 'gold') {
      const { records } = judgeFiles(folder, suite.id, event.failureMode!);
      const kept = await readEvidence(records);
      if (!kept.ok) return kept;
      if (!kept.value.some((each) => each.recordId === event.recordId)) {
        const item = items.get(event.itemId)!;
        // The output is stored first, so no label can point at something that is gone.
        await appendLine(records, evidenceOf(item));
      }
    }
    await appendLine(labelsFor(event), event);
  }
  return done(`${accepted.length} labels merged`);
}
