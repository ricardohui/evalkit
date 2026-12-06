import { createHash } from 'node:crypto';
import type { Score, Scorer } from './base.ts';

const MEMORY_ENTRIES = 1000;
// Bump when a judge's instructions change, so older scores are not reused.
const CACHE_VERSION = 1;

export type ScoreStore = {
  get(key: string): Promise<Score | undefined>;
  set(key: string, score: Score): Promise<void>;
};

export type ScoreCache = ScoreStore & { statistics(): { hits: number; misses: number } };

export const usesModel = ({ config }: Scorer): boolean => 'model' in config || 'judges' in config;

export function memoryStore(): ScoreStore {
  const entries = new Map<string, Score>();
  return {
    async get(key) {
      const found = entries.get(key);
      if (found) {
        entries.delete(key);
        entries.set(key, found);
      }
      return found;
    },
    async set(key, score) {
      entries.set(key, score);
      if (entries.size > MEMORY_ENTRIES) entries.delete(entries.keys().next().value!);
    },
  };
}

export function scoreCache(lasting: ScoreStore): ScoreCache {
  const memory = memoryStore();
  let hits = 0;
  let misses = 0;
  return {
    async get(key) {
      const found = (await memory.get(key)) ?? (await lasting.get(key));
      if (found) {
        hits++;
        await memory.set(key, found);
      } else misses++;
      return found;
    },
    async set(key, score) {
      await memory.set(key, score);
      await lasting.set(key, score);
    },
    statistics: () => ({ hits, misses }),
  };
}

export function cached(scorer: Scorer, cache: ScoreCache, provider = ''): Scorer {
  return {
    ...scorer,
    async score(judged) {
      const key = createHash('sha256')
        .update(JSON.stringify([CACHE_VERSION, provider, scorer.name, scorer.config, judged]))
        .digest('hex');
      const found = await cache.get(key);
      if (found) return found;
      const score = await scorer.score(judged);
      const { modelCalls, ...free } = score;
      if (score.kind !== 'error') await cache.set(key, free as Score);
      return score;
    },
  };
}
