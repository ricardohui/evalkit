import { randomUUID } from 'node:crypto';
import type { LabelEvent } from '../../src/suite/validation/labels.ts';

export const aLabel = (overrides: Partial<LabelEvent> = {}): LabelEvent => ({
  schema: 'evalkit.label/v1',
  labelId: randomUUID(),
  itemId: overrides.recordId ?? 'record',
  recordId: 'record',
  task: 'gold',
  failureMode: 'rude',
  verdict: 'pass',
  note: '',
  annotator: 'sam',
  aiAssisted: false,
  tool: { name: 'test', version: '1' },
  createdAt: '2026-12-04T00:00:00.000Z',
  ...overrides,
});
