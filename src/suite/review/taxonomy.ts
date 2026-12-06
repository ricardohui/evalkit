// Candidate Failure Modes grouped by a person from the notes on failed traces.
import { z } from 'zod';
import { currentLabels, type LabelEvent } from '../validation/labels.ts';
import type { ReviewItem } from './protocol.ts';

export const draftSchema = z.object({
  groups: z.array(z.object({
    id: z.string(),
    title: z.string(),
    fail: z.string(),
    pass: z.string(),
    recordIds: z.array(z.string()),
  })),
});

export type Draft = z.infer<typeof draftSchema>;

export type FailedNote = { readonly recordId: string; readonly caseId: string; readonly note: string };

export function failedNotes(events: readonly LabelEvent[], items: readonly ReviewItem[]): FailedNote[] {
  const caseOf = new Map(items.map(({ record }) => [record.recordId, record.caseId]));
  return currentLabels(events).flatMap(({ recordId, verdict, note }) => {
    const caseId = caseOf.get(recordId);
    return verdict === 'fail' && caseId !== undefined ? [{ recordId, caseId, note }] : [];
  });
}

const ID = /^[a-z][a-z0-9_]*$/;

export function acceptProblems({ groups }: Draft, notes: readonly FailedNote[]): string[] {
  const failed = new Set(notes.map((each) => each.recordId));
  const ids = groups.map((each) => each.id);
  const placed = groups.flatMap((each) => each.recordIds);
  return [
    ...(groups.length ? [] : ['there are no groups']),
    ...[...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))].map((id) => `two groups have the id ${id}`),
    ...(new Set(placed).size === placed.length ? [] : ['a note is in two groups']),
    ...groups.flatMap(({ id, title, fail, pass, recordIds }) => [
      ...(ID.test(id) ? [] : [`${id || '(no id)'} is not a snake_case id`]),
      ...(title.trim() ? [] : [`${id} needs a title`]),
      ...(fail.trim() ? [] : [`${id} needs a Fail definition`]),
      ...(pass.trim() ? [] : [`${id} needs a Pass definition`]),
      ...(recordIds.length ? [] : [`${id} has no notes`]),
      ...(recordIds.every((each) => failed.has(each)) ? [] : [`${id} holds a record that is not a failed trace`]),
    ]),
  ];
}

export const accepted = ({ groups }: Draft, reviewed: number) => ({
  acceptedAt: new Date().toISOString(),
  reviewed,
  failureModes: groups.map(({ id, title, fail, pass, recordIds }) => ({
    id,
    title,
    fail,
    pass,
    status: 'candidate',
    count: recordIds.length,
    exampleRecordIds: recordIds,
  })),
});
