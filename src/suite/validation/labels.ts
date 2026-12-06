// Human labels, append-only: a correction is a new line that supersedes an earlier one.
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../../result.ts';
import { evidenceSchema, type Evidence } from './evidence.ts';

export const VERDICTS = ['pass', 'fail', 'defer'] as const;

export const labelSchema = z.object({
  schema: z.literal('evalkit.label/v1'),
  labelId: z.string(),
  itemId: z.string(),
  recordId: z.string(),
  task: z.enum(['open_coding', 'apply_modes', 'gold']),
  failureMode: z.string().optional(),
  verdict: z.enum(VERDICTS),
  note: z.string().default(''),
  firstFailureStep: z.number().int().nonnegative().optional(),
  annotator: z.string(),
  aiAssisted: z.boolean(),
  tool: z.object({ name: z.string(), version: z.string() }),
  supersedes: z.string().optional(),
  createdAt: z.string(),
});

export type LabelEvent = z.infer<typeof labelSchema>;

export type JudgeFiles = {
  readonly labels: string;
  readonly records: string;
  readonly splits: string;
  readonly validation: string;
};

export function judgeFiles(suiteFolder: string, suiteId: string, mode: string): JudgeFiles {
  const file = (kind: string) => join(suiteFolder, 'judges', suiteId, `${mode}.${kind}`);
  return {
    labels: file('labels.jsonl'),
    records: file('records.jsonl'),
    splits: file('splits.json'),
    validation: file('validation.json'),
  };
}

async function jsonLines<Line>(path: string, shape: z.ZodType<Line>): Promise<Result<Line[], string>> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success([]);
    return failure(`cannot read ${path}: ${(error as Error).message}`);
  }
  const lines: Line[] = [];
  for (const [index, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    try {
      lines.push(shape.parse(JSON.parse(line)));
    } catch (error) {
      return failure(`${path} line ${index + 1} is not valid: ${(error as Error).message}`);
    }
  }
  return success(lines);
}

export const readLabels = (path: string) => jsonLines<LabelEvent>(path, labelSchema);
export const readEvidence = (path: string) => jsonLines<Evidence>(path, evidenceSchema);

export async function appendLine(path: string, line: object): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(line)}\n`);
}

export function currentLabels(events: readonly LabelEvent[]): LabelEvent[] {
  const superseded = new Set(events.map((each) => each.supersedes));
  return events.filter((each) => !superseded.has(each.labelId));
}

// One verdict per record that people agree on. AI-assisted and deferred labels are not evidence.
export function agreedVerdicts(events: readonly LabelEvent[]): { verdicts: Map<string, 'pass' | 'fail'>; disputed: number } {
  const given = currentLabels(events).filter((each) => !each.aiAssisted && each.verdict !== 'defer');
  const verdicts = new Map<string, 'pass' | 'fail'>();
  let disputed = 0;
  for (const [recordId, labels] of Map.groupBy(given, (each) => each.recordId)) {
    const [first, ...others] = [...new Set(labels.map((each) => each.verdict as 'pass' | 'fail'))];
    if (others.length) disputed++;
    else verdicts.set(recordId, first!);
  }
  return { verdicts, disputed };
}
