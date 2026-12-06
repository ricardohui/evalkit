import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { ScoreStore } from '../scorers/cached.ts';

const UNUSED_LIMIT_MS = 30 * 24 * 60 * 60 * 1000;

const scoreSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scored'), value: z.number().min(0).max(1), passed: z.boolean(), reason: z.string() }),
  z.object({ kind: z.literal('not-applicable'), reason: z.string() }),
]);

export async function fileStore(directory: string): Promise<ScoreStore> {
  await removeUnused(directory);
  const pathOf = (key: string) => join(directory, `${key}.json`);
  return {
    async get(key) {
      try {
        const score = scoreSchema.parse(JSON.parse(await readFile(pathOf(key), 'utf8')));
        const now = new Date();
        await utimes(pathOf(key), now, now);
        return score;
      } catch {
        return undefined;
      }
    },
    async set(key, score) {
      await mkdir(directory, { recursive: true });
      await writeFile(pathOf(key), JSON.stringify(score));
    },
  };
}

async function removeUnused(directory: string): Promise<void> {
  const names = await readdir(directory).catch(() => []);
  for (const name of names.filter((each) => each.endsWith('.json'))) {
    const path = join(directory, name);
    const found = await stat(path).catch(() => undefined);
    if (found && Date.now() - found.mtimeMs > UNUSED_LIMIT_MS) await rm(path, { force: true });
  }
}
