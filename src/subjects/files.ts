// Relative file paths and contents: a case's fixtures and what an agent wrote.
import { isAbsolute, normalize, sep } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';

export type Files = Readonly<Record<string, string>>;

const isInside = (path: string) =>
  !isAbsolute(path) && normalize(path) !== '.' && !normalize(path).split(sep).includes('..');

export const relativePathSchema = z.string().refine(isInside, { error: (issue) => `${String(issue.input)} is not inside the folder` });

const fixturesSchema = z.record(z.string(), z.string()).default({});

export function fixturesOf(metadata: Readonly<Record<string, unknown>>): Result<Files, string> {
  const parsed = fixturesSchema.safeParse(metadata['files']);
  if (!parsed.success) return failure('metadata.files must map paths to text');
  const outside = Object.keys(parsed.data).find((path) => !isInside(path));
  return outside === undefined ? success(parsed.data) : failure(`fixture ${outside} is not inside the folder`);
}
