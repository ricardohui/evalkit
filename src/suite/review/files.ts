// Reads and checks queue and label files, naming the line of each problem.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { failure, success, type Result } from '../../result.ts';
import { labelSchema, type LabelEvent } from '../validation/labels.ts';
import { reviewItemSchema, type ReviewItem } from './protocol.ts';
import { labelProblem } from './rules.ts';

type Checked = { readonly items: ReviewItem[]; readonly labels: LabelEvent[]; readonly problems: string[] };

async function lines<Value>(path: string, shape: z.ZodType<Value>, accept: (value: Value) => string | undefined): Promise<string[]> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    return [`cannot read ${path}: ${(error as Error).message}`];
  }
  return text.split('\n').flatMap((line, index) => {
    if (!line.trim()) return [];
    const at = `${path} line ${index + 1}`;
    let document: unknown;
    try {
      document = JSON.parse(line);
    } catch {
      return [`${at}: not JSON`];
    }
    const parsed = shape.safeParse(document);
    if (!parsed.success) return [`${at}: ${z.prettifyError(parsed.error).replace(/\s+/g, ' ')}`];
    const problem = accept(parsed.data);
    return problem ? [`${at}: ${problem}`] : [];
  });
}

export async function checkReview(queuePath: string, labelPaths: readonly string[]): Promise<Checked> {
  const items = new Map<string, ReviewItem>();
  const problems = await lines(queuePath, reviewItemSchema, (item) => {
    if (items.has(item.itemId)) return `item id ${item.itemId} is used twice`;
    items.set(item.itemId, item);
    if (item.task === 'apply_modes') return 'apply_modes queues cannot be labelled by this page';
    return item.task === 'gold' && item.failureModes.length !== 1 ? 'a gold item names exactly one failure mode' : undefined;
  });
  const labels: LabelEvent[] = [];
  for (const path of labelPaths) {
    problems.push(...await lines(path, labelSchema, (event) => {
      const problem = labelProblem(event as LabelEvent, { items, earlier: labels });
      labels.push(event as LabelEvent);
      return problem;
    }));
  }
  return { items: [...items.values()], labels, problems };
}

export async function readQueue(path: string): Promise<Result<ReviewItem[], string>> {
  const { items, problems } = await checkReview(path, []);
  if (problems.length) return failure(`cannot use queue ${path}:\n${problems.slice(0, 10).join('\n')}`);
  return items.length ? success(items) : failure(`${path} holds no items`);
}
