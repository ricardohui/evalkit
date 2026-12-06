// What the judge is validated on, taken from a review item of any producer.
import { z } from 'zod';
import type { Evidence } from '../validation/evidence.ts';
import type { ReviewItem } from './protocol.ts';

const files = z.record(z.string(), z.string());
const contexts = z.array(z.string());

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value));

function requestOf({ case: evalCase, record }: ReviewItem): string {
  const input = evalCase?.input;
  if (typeof input === 'string') return input;
  if (input && !Array.isArray(input)) return [...(input.earlierTurns ?? []), input.userMessage].join('\n');
  const messages = input ?? record.steps.flatMap((step) => (step.kind === 'message' ? [step] : []));
  return messages.filter((each) => each.role === 'user').map((each) => each.content).join('\n');
}

export function evidenceOf(item: ReviewItem): Evidence {
  const { recordId, caseId, output, artifacts } = item.record;
  const written = files.safeParse(artifacts['files']);
  const passages = contexts.safeParse(artifacts['contexts']);
  const reference = item.case?.reference;
  return {
    recordId,
    caseId,
    request: requestOf(item),
    ...(reference === undefined ? {} : { reference: asText(reference) }),
    output,
    ...(passages.success ? { contexts: passages.data } : {}),
    ...(written.success ? { files: written.data } : {}),
  };
}
