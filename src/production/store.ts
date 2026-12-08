import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Alert, QualityWindow } from './alerts.ts';
import type { ProductionSample, SampleStore } from './monitor.ts';

const DAY_MS = 86_400_000;
const DEFAULT_RETENTION_DAYS = 30;

export function fileProductionStore(directory: string, { retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
  const samplesPath = join(directory, 'samples.jsonl');
  const read = async (name: string) =>
    readFile(join(directory, name), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
  const replace = async (path: string, content: string) => {
    await mkdir(directory, { recursive: true });
    await writeFile(`${path}.tmp`, content);
    await rename(`${path}.tmp`, path);
  };
  const list = async <T>(name: string): Promise<T[]> => JSON.parse((await read(name)) || '[]') as T[];

  async function samples(): Promise<ProductionSample[]> {
    return (await read('samples.jsonl')).split('\n').flatMap((line) => {
      try {
        const sample = JSON.parse(line) as Partial<ProductionSample>;
        return Array.isArray(sample.verdicts) ? [sample as ProductionSample] : [];
      } catch {
        return [];
      }
    });
  }

  async function removeOlderThan(days: number, now = new Date()): Promise<void> {
    const stored = await samples();
    const kept = stored.filter((sample) => now.getTime() - Date.parse(sample.at) <= days * DAY_MS);
    if (kept.length < stored.length) await replace(samplesPath, kept.map((sample) => `${JSON.stringify(sample)}\n`).join(''));
  }

  let cleanedOn = '';
  const store: SampleStore = {
    async add(sample) {
      await mkdir(directory, { recursive: true });
      if (cleanedOn !== sample.at.slice(0, 10)) {
        cleanedOn = sample.at.slice(0, 10);
        await removeOlderThan(retentionDays, new Date(sample.at));
      }
      await appendFile(samplesPath, `${JSON.stringify(sample)}\n`);
    },
    samples,
  };

  return {
    ...store,
    removeOlderThan,
    windows: () => list<QualityWindow>('windows.json'),
    alerts: () => list<Alert>('alerts.json'),
    saveWindows: (windows: readonly QualityWindow[]) => replace(join(directory, 'windows.json'), JSON.stringify(windows, null, 2)),
    saveAlerts: (alerts: readonly Alert[]) => replace(join(directory, 'alerts.json'), JSON.stringify(alerts, null, 2)),
  };
}
