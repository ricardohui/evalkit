// For producers and reviewer pages written in other languages.
import { z } from 'zod';
import { labelSchema } from '../validation/labels.ts';
import { reviewItemSchema } from './protocol.ts';

// "input" describes what may be written, so fields with defaults are optional.
export const publishedSchemas = (): Record<string, object> => ({
  'review-item.v1.json': z.toJSONSchema(reviewItemSchema, { io: 'input' }),
  'label.v1.json': z.toJSONSchema(labelSchema, { io: 'input' }),
});
