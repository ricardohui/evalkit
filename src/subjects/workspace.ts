// The throwaway folder an agent works in, seeded with a case's fixture files.
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import type { Files } from './files.ts';

const MAX_FILES = 50;
const MAX_FILE_BYTES = 100_000;

export async function writeFiles(folder: string, files: Files): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), content);
  }
}

export async function inTemporaryFolder<Value>(work: (folder: string) => Promise<Value>): Promise<Value> {
  const folder = await mkdtemp(join(tmpdir(), 'evalkit-work-'));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// For work that outlives one call: the caller removes the folder.
export async function openTemporaryFolder(): Promise<{ path: string; remove(): Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), 'evalkit-work-'));
  return { path, remove: () => rm(path, { recursive: true, force: true }) };
}

// Symbolic links are skipped, so nothing outside the folder is ever read.
export async function changedFiles(folder: string, original: Files): Promise<Files> {
  const changed: Record<string, string> = {};
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || Object.keys(changed).length >= MAX_FILES) continue;
    const full = join(entry.parentPath, entry.name);
    const path = relative(folder, full);
    if ((await stat(full)).size > MAX_FILE_BYTES) continue;
    const content = await readFile(full, 'utf8');
    if (content !== original[path]) changed[path] = content;
  }
  return changed;
}
