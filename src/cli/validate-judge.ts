import { parseArgs } from 'node:util';
import type { ModelRunner } from '../model-runners/model-runner.ts';
import { retrying } from '../model-runners/retrying.ts';
import { failure, success, type Result } from '../result.ts';
import { promptHash } from '../suite/judge.ts';
import { loadSuite } from '../suite/load.ts';
import { firstVerdicts, measure, stability, type Measurement } from '../suite/validation/measure.ts';
import { judgeFiles } from '../suite/validation/labels.ts';
import { rates } from '../suite/validation/metrics.ts';
import { rateProblem, writeJson } from '../suite/validation/record.ts';
import { judgeSetup } from '../suite/validation/setup.ts';
import { assignSplits, shortfalls } from '../suite/validation/splits.ts';
import { loadConfig, type Config, type Provider } from './config.ts';
import { judgedMode } from './judged-mode.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const VALIDATE_JUDGE_USAGE =
  'usage: evalkit validate-judge <file.eval.ts> --mode <id> (--dev [--repeats 3|4|5] | --freeze [--retest]) [--config <file>]';

const REPEATS = [3, 4, 5];
const STABLE_ENOUGH = 0.9;

const percent = (rate: number) => `${(rate * 100).toFixed(1)}%`;

export type RunnerFor = (provider: Provider, config: Config) => ModelRunner;

export async function validateJudgeCommand(args: string[], runnerFor: RunnerFor): Promise<Result<CommandOutcome, string>> {
  let options;
  try {
    const text = { type: 'string' } as const;
    const flag = { type: 'boolean' } as const;
    options = parseArgs({
      args,
      allowPositionals: true,
      options: { mode: text, dev: flag, freeze: flag, retest: flag, repeats: text, config: text },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${VALIDATE_JUDGE_USAGE}`);
  }
  const { positionals: [path], values } = options;
  if (!path || !values.mode || Boolean(values.dev) === Boolean(values.freeze)) return failure(VALIDATE_JUDGE_USAGE);
  const repeats = Number(values.repeats ?? REPEATS[0]);
  if (!REPEATS.includes(repeats)) return failure(`--repeats must be 3, 4 or 5\n${VALIDATE_JUDGE_USAGE}`);

  const config = await loadConfig(values.config);
  if (!config.ok) return config;
  const loaded = await loadSuite(path);
  if (!loaded.ok) return loaded;
  const { suite, folder } = loaded.value;
  const judged = judgedMode(suite, values.mode);
  if (!judged.ok) return judged;
  const { mode, assessor } = judged.value;

  const files = judgeFiles(folder, suite.id, mode.id);
  const found = await judgeSetup(files);
  if (!found.ok) return found;
  const { labelled, disputed, validation } = found.value;
  if (values.freeze && validation && !values.retest) {
    return failure(`${files.validation} already exists. The test split should be used once; --retest runs it again and records that`);
  }
  const splits = assignSplits(labelled, found.value.splits);
  const missing = shortfalls(labelled, splits);
  if (missing.length) return failure(`not enough labels for ${mode.id}:\n${missing.join('\n')}`);
  await writeJson(files.splits, splits);
  const resplit = await judgeSetup(files);
  if (!resplit.ok) return resplit;
  const { examples } = resplit.value;

  const split = values.dev ? 'dev' : 'test';
  const { maxConcurrency, maxRetries, prices, budgetUsd } = config.value;
  const measurement = await measure(labelled.filter((each) => splits[each.caseId] === split), {
    backend: { runner: retrying(runnerFor(assessor.provider, config.value), { retries: maxRetries }), model: assessor.model },
    mode,
    examples,
    runs: values.dev ? repeats : 1,
    maxConcurrency,
    prices,
    ...(budgetUsd === undefined ? {} : { budgetUsd }),
  });
  if (!measurement.ok) return measurement;

  const verdicts = firstVerdicts(measurement.value.records);
  const measured = rates(verdicts);
  const count = (human: 'pass' | 'fail') => verdicts.filter((each) => each.human === human).length;
  const summary = [
    `${mode.id}: ${assessor.name} (${assessor.model}) on ${split}`,
    `true pass rate ${percent(measured.tpr)} of ${count('pass')} Pass labels`,
    `true fail rate ${percent(measured.tnr)} of ${count('fail')} Fail labels`,
    `cost $${measurement.value.costUsd.toFixed(4)}`,
    ...(disputed ? [`${disputed} records left out: annotators disagree`] : []),
  ];
  const done = (lines: string[]) => success<CommandOutcome>({ output: [...summary, ...lines].join('\n'), exitCode: EXIT_PASSED });
  if (values.dev) return done(devLines(measurement.value, repeats));

  const record = {
    failureMode: mode.id,
    judgeModel: assessor.model,
    provider: assessor.provider,
    promptHash: promptHash(mode, examples),
    trainRecordIds: examples.map((each) => each.recordId),
    ...measured,
    nTestPass: count('pass'),
    nTestFail: count('fail'),
    testVerdicts: verdicts,
    retests: validation ? validation.retests + 1 : 0,
    validatedAt: new Date().toISOString(),
  };
  await writeJson(files.validation, record);
  const problem = rateProblem(measured, assessor);
  return done([
    ...(record.retests ? [`test has been run ${record.retests + 1} times`] : []),
    problem ? `this judge may not gate: ${problem}` : 'this judge may gate',
    `recorded in ${files.validation}`,
  ]);
}

function devLines({ records }: Measurement, repeats: number): string[] {
  const stable = stability(records);
  return [
    `stability ${percent(stable)} over ${repeats} runs`,
    ...(stable < STABLE_ENOUGH ? ['warning: verdicts flip between runs; the pass and fail definitions may be unclear'] : []),
    ...records
      .filter(({ verdict, verdicts }) => verdicts[0] !== verdict)
      .map(({ recordId, verdict, verdicts, reason }) =>
        `human ${verdict}, judge ${verdicts[0]}: ${recordId} - ${reason.replace(/\s+/g, ' ').slice(0, 200)}`),
  ];
}
