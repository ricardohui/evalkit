// What a judge, and the person labelling for it, gets to see of one Trial.
import { z } from 'zod';
import type { EvalRecord, SuiteCase } from '../define.ts';

export const evidenceSchema = z.object({
  recordId: z.string(),
  caseId: z.string(),
  request: z.string(),
  reference: z.string().optional(),
  output: z.string(),
  contexts: z.array(z.string()).optional(),
  files: z.record(z.string(), z.string()).optional(),
});

export type Evidence = z.infer<typeof evidenceSchema>;

export type Shown = Omit<Evidence, 'recordId' | 'caseId'>;

export const shown = (
  { output, contexts, files }: Pick<EvalRecord, 'output' | 'contexts' | 'files'>,
  { input, reference }: SuiteCase,
): Shown => ({
  request: [...(input.earlierTurns ?? []), input.userMessage].join('\n'),
  ...(reference === undefined ? {} : { reference }),
  output: output.text,
  ...(contexts ? { contexts: [...contexts] } : {}),
  ...(files ? { files: { ...files } } : {}),
});

export const filesText = (files: Readonly<Record<string, string>>) =>
  // Said outright, or a judge assesses the reply as if it were the work.
  Object.entries(files).map(([path, content]) => `--- ${path}\n${content}`).join('\n') || 'No file was written.';
