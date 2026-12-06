import { readFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { agreementOf, goldCheck } from '../annotation/agreement.ts';
import {
  annotatedCount, calibrationCases, createBatch, goldenCandidates, isComplete, pendingFor, STRATEGIES,
  type Annotation, type Batch, type GoldQuestion,
} from '../annotation/batch.ts';
import { goldSchema, loadBatch, saveBatch } from '../annotation/store.ts';
import { loadBaseline } from '../ci/baseline.ts';
import { percent } from '../ci/gate.ts';
import { judgeModelsOf } from '../ci/judge-drift.ts';
import { saveDataset } from '../datasets/loader.ts';
import { failure, success, type Result } from '../result.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const ANNOTATE_USAGE = [
  'usage: evalkit annotate create <report.json> --out <batch.json> [--strategy mixed|failures|disagreement|random] [--size <n>] [--gold <gold.json>]',
  '       evalkit annotate do <batch.json> --annotator <name>',
  '       evalkit annotate status|agreement <batch.json>',
  '       evalkit annotate calibration|golden <batch.json> --out <file>',
].join('\n');

type Options = { out?: string; strategy?: string; size?: string; gold?: string; annotator?: string };

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

export async function annotateCommand(args: string[]): Promise<Result<CommandOutcome, string>> {
  let parsed;
  try {
    const text = { type: 'string' } as const;
    parsed = parseArgs({ args, allowPositionals: true, options: { out: text, strategy: text, size: text, gold: text, annotator: text } });
  } catch (error) {
    return failure(`${(error as Error).message}\n${ANNOTATE_USAGE}`);
  }
  const { positionals: [action, path] } = parsed;
  const options = parsed.values as Options;
  if (path === undefined) return failure(ANNOTATE_USAGE);
  if (action === 'create') return create(path, options);

  const batch = await loadBatch(path);
  if (!batch.ok) return batch;
  if (action === 'do') return options.annotator ? annotate(path, batch.value, options.annotator) : failure(ANNOTATE_USAGE);
  if (action === 'status') {
    const state = isComplete(batch.value) ? 'complete' : 'incomplete';
    return done(`${annotatedCount(batch.value)}/${batch.value.items.length} annotated, ${state}`);
  }
  if (action === 'agreement') return done(agreementLines(batch.value));
  if (!options.out) return failure(ANNOTATE_USAGE);
  if (action === 'calibration') {
    const cases = calibrationCases(batch.value);
    const judgeModel = batch.value.source?.judgeModel;
    if (cases.length === 0 || !judgeModel) return failure('the batch has no annotated items that a judge also scored');
    await writeFile(options.out, `${JSON.stringify({ judgeModel, cases }, null, 2)}\n`);
    return done(`wrote ${cases.length} calibration cases to ${options.out}`);
  }
  if (action === 'golden') {
    const cases = goldenCandidates(batch.value);
    await saveDataset({ name: 'candidates', cases }, options.out);
    return done(`wrote ${cases.length} golden candidates to ${options.out}`);
  }
  return failure(ANNOTATE_USAGE);
}

async function create(reportPath: string, options: Options): Promise<Result<CommandOutcome, string>> {
  const strategy = STRATEGIES.find((each) => each === (options.strategy ?? 'mixed'));
  const size = options.size === undefined ? undefined : Number(options.size);
  if (!options.out || !strategy || (size !== undefined && !(Number.isInteger(size) && size > 0))) return failure(ANNOTATE_USAGE);
  const report = await loadBaseline(reportPath);
  if (!report.ok) return report;
  let gold: GoldQuestion[] = [];
  if (options.gold) {
    try {
      gold = goldSchema.parse(JSON.parse(await readFile(options.gold, 'utf8'))) as GoldQuestion[];
    } catch (error) {
      return failure(`cannot read gold questions ${options.gold}: ${(error as Error).message}`);
    }
  }
  const [judgeModel] = judgeModelsOf(report.value.run.scorers ?? []);
  const batch = createBatch(report.value.datasetName, report.value.results, {
    strategy,
    gold,
    ...(size === undefined ? {} : { size }),
    source: { dataset: report.value.datasetName, ...(judgeModel ? { judgeModel } : {}) },
  });
  if (batch.items.length === 0) return failure('nothing in the report matches that strategy');
  const existing = await loadBatch(options.out);
  if (existing.ok && existing.value.annotations.length > 0) return failure(`${options.out} already holds annotations; choose another file`);
  await saveBatch(batch, options.out);
  return done(`queued ${batch.items.length} items in ${options.out}`);
}

async function annotate(path: string, batch: Batch, annotator: string): Promise<Result<CommandOutcome, string>> {
  const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const ask = async (question: string) => {
    process.stdout.write(question);
    const next = await lines.next();
    return next.done ? undefined : next.value.trim();
  };
  let current = batch;
  const pending = pendingFor(batch, annotator);
  for (const [index, item] of pending.entries()) {
    process.stdout.write(
      `\n[${index + 1}/${pending.length}]\nINPUT: ${item.input}\nOUTPUT: ${item.output}\n${item.expected === undefined ? '' : `EXPECTED: ${item.expected}\n`}`,
    );
    let answer = await ask('score 1-5, s to skip, q to quit: ');
    while (answer !== undefined && !/^[1-5sq]$/.test(answer)) answer = await ask('enter 1 to 5, s or q: ');
    if (answer === undefined || answer === 'q') break;
    if (answer === 's') continue;
    const label = await ask('label (optional): ');
    const reasoning = await ask('reasoning (optional): ');
    const annotation: Annotation = {
      itemId: item.id,
      annotator,
      score: Number(answer),
      ...(label ? { label } : {}),
      ...(reasoning ? { reasoning } : {}),
      at: new Date().toISOString(),
    };
    // Reloaded each time so a second annotator working on the same file is not overwritten.
    const latest = await loadBatch(path);
    if (!latest.ok) return latest;
    current = { ...latest.value, annotations: [...latest.value.annotations, annotation] };
    await saveBatch(current, path);
  }
  process.stdin.destroy();
  return done(`\n${annotatedCount(current)}/${current.items.length} items annotated`);
}

function agreementLines(batch: Batch): string {
  const { items, exact, withinOne, meanSpread, kappa, problemCases, missedTargets } = agreementOf(batch);
  return [
    ...(items === 0
      ? ['no item has two annotators yet']
      : [
          `${items} items with two or more annotators`,
          `exact ${percent(exact)}, within one ${percent(withinOne)}, mean spread ${meanSpread.toFixed(2)}, kappa ${kappa === null ? 'undefined' : kappa.toFixed(2)}`,
          ...(problemCases.length ? [`problem cases: ${problemCases.join(', ')}`] : []),
          missedTargets.length ? `targets missed: ${missedTargets.join(', ')}` : 'all targets met',
        ]),
    ...goldCheck(batch).map(({ annotator, answered, agreement, flagged }) =>
      `gold: ${annotator} ${percent(agreement)} of ${answered}${flagged ? ' - below 75%, review' : ''}`),
  ].join('\n');
}
