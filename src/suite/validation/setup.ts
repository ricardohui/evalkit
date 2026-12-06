// What is on disk for one judged Failure Mode.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../../result.ts';
import { fewShot, labelledRecords, type Example } from './examples.ts';
import type { Assessor, FailureMode } from '../define.ts';
import { promptHash } from '../judge.ts';
import type { PreparedJudge } from '../run.ts';
import { agreedVerdicts, judgeFiles, readEvidence, readLabels, type JudgeFiles } from './labels.ts';
import { readValidation, standing, type JudgeValidation } from './record.ts';
import { SPLITS, type Splits } from './splits.ts';

export type JudgeSetup = {
  readonly labelled: readonly Example[];
  readonly disputed: number;
  readonly splits: Splits;
  readonly examples: readonly Example[];
  readonly validation?: JudgeValidation;
};

const splitsSchema = z.record(z.string(), z.enum(SPLITS));

async function readSplits(path: string): Promise<Result<Splits, string>> {
  try {
    return success(splitsSchema.parse(JSON.parse(await readFile(path, 'utf8'))));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success({});
    return failure(`cannot read splits ${path}: ${(error as Error).message}`);
  }
}

export async function judgeSetup(files: JudgeFiles): Promise<Result<JudgeSetup, string>> {
  const labels = await readLabels(files.labels);
  if (!labels.ok) return labels;
  const records = await readEvidence(files.records);
  if (!records.ok) return records;
  const splits = await readSplits(files.splits);
  if (!splits.ok) return splits;
  const validation = await readValidation(files.validation);
  if (!validation.ok) return validation;

  const { verdicts, disputed } = agreedVerdicts(labels.value);
  const labelled = labelledRecords(records.value, verdicts);
  return success({
    labelled,
    disputed,
    splits: splits.value,
    examples: fewShot(labelled, splits.value),
    ...(validation.value ? { validation: validation.value } : {}),
  });
}

export async function prepareJudge(
  suiteFolder: string,
  suiteId: string,
  mode: FailureMode,
  assessor: Extract<Assessor, { kind: 'judge' }>,
): Promise<Result<PreparedJudge, string>> {
  const found = await judgeSetup(judgeFiles(suiteFolder, suiteId, mode.id));
  if (!found.ok) return found;
  const { splits, examples, validation } = found.value;
  const inUse = { ...assessor, promptHash: promptHash(mode, examples) };
  return success({
    examples,
    trainCases: new Set(Object.keys(splits).filter((caseId) => splits[caseId] === 'train')),
    standing: standing(validation, inUse, new Date()),
  });
}
