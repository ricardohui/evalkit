// A case may name a folder beside the dataset; its files become the case's fixtures.
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { failure, success, type Result } from '../result.ts';
import { relativePathSchema } from '../subjects/files.ts';
import type { EvalCase } from '../types.ts';

const IGNORED = new Set(['node_modules', '.git']);
const MAX_FILES = 50;

export async function withRepoFiles(evalCase: EvalCase, datasetFolder: string): Promise<Result<EvalCase, string>> {
  const { repo, files, ...metadata } = evalCase.metadata;
  if (repo === undefined) return success(evalCase);
  const named = relativePathSchema.safeParse(repo);
  if (!named.success) return failure(`repo ${String(repo)} must be a folder beside the dataset`);
  const root = resolve(datasetFolder, named.data);
  let paths: string[];
  try {
    // Symbolic links are not files here, so nothing outside the repo is read.
    paths = (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .filter((path) => !path.split(sep).some((part) => IGNORED.has(part)))
      .sort();
  } catch (error) {
    return failure(`cannot read repo ${named.data}: ${(error as Error).message}`);
  }
  if (paths.length > MAX_FILES) return failure(`repo ${named.data} has more than ${MAX_FILES} files`);
  const read = await Promise.all(paths.map(async (path) => [path, await readFile(join(root, path), 'utf8')]));
  return success({ ...evalCase, metadata: { ...metadata, files: { ...Object.fromEntries(read), ...(files as object) } } });
}
