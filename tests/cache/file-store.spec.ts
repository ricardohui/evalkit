import { existsSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileStore } from '../../src/cache/file-store.ts';
import { temporaryDirectory } from '../support/cli.ts';

const score = { kind: 'scored', value: 1, passed: true, reason: 'ok' } as const;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

describe('file score store', () => {
  it('keeps scores across instances', async () => {
    const directory = temporaryDirectory();
    await (await fileStore(directory)).set('abc', score);

    expect(await (await fileStore(directory)).get('abc')).toEqual(score);
  });

  it('removes entries unused for 30 days, and a use renews them', async () => {
    const directory = temporaryDirectory();
    const store = await fileStore(directory);
    await store.set('used', score);
    await store.set('stale', score);
    for (const key of ['used', 'stale']) utimesSync(join(directory, `${key}.json`), daysAgo(31), daysAgo(31));
    await store.get('used');

    await fileStore(directory);

    expect(existsSync(join(directory, 'used.json'))).toBe(true);
    expect(existsSync(join(directory, 'stale.json'))).toBe(false);
  });

  it('treats a damaged entry as missing', async () => {
    const directory = temporaryDirectory();
    writeFileSync(join(directory, 'bad.json'), '{');

    expect(await (await fileStore(directory)).get('bad')).toBeUndefined();
  });
});
