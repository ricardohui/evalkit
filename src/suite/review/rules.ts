// The protocol's rules live here, so no reviewer page can break them.
import type { LabelEvent } from '../validation/labels.ts';
import type { ReviewItem } from './protocol.ts';

export type LabelContext = {
  readonly items: ReadonlyMap<string, ReviewItem>;
  // Labels already accepted, which a correction may supersede.
  readonly earlier: readonly LabelEvent[];
  readonly failureModes?: readonly string[];
};

export function labelProblem(event: LabelEvent, { items, earlier, failureModes }: LabelContext): string | undefined {
  const item = items.get(event.itemId);
  if (!item) return `unknown item ${event.itemId}`;
  if (event.recordId !== item.record.recordId) return `record ${event.recordId} does not match the item`;
  if (event.task !== item.task) return `task ${event.task} does not match the queue's task ${item.task}`;
  const asked = item.task === 'gold' ? item.failureModes[0]?.id : undefined;
  if (event.failureMode !== asked) return `failure mode ${event.failureMode ?? '(none)'} is not the one this item asks about`;
  if (asked && failureModes && !failureModes.includes(asked)) return `failure mode ${asked} is not in the suite`;
  if (event.aiAssisted && (item.blind || item.task === 'gold')) return 'AI-assisted labels are not accepted from blind or gold queues';
  if (event.supersedes !== undefined && !earlier.some((each) =>
    each.labelId === event.supersedes && each.recordId === event.recordId && each.annotator === event.annotator)) {
    return `supersedes ${event.supersedes}, which is not an earlier label of this record by ${event.annotator}`;
  }
  return undefined;
}
