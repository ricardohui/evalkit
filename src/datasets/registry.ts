import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';
import { checksum } from '../runners/case-id.ts';
import type { Dataset } from '../types.ts';
import { loadDataset, serialiseCases, type DatasetSource } from './loader.ts';

const SAFE_NAME = /^[A-Za-z0-9][\w.-]*$/;
const REFERENCE_PREFIX = 'registry:';
const INDEX = 'versions.json';

const versionSchema = z.object({
  label: z.string().regex(SAFE_NAME),
  changelog: z.string(),
  caseCount: z.number(),
  createdAt: z.string(),
  checksum: z.string(),
});

export type DatasetVersion = z.infer<typeof versionSchema>;

export function datasetRegistry(root: string) {
  async function history(name: string): Promise<Result<DatasetVersion[], string>> {
    if (!SAFE_NAME.test(name)) return failure(`"${name}" is not a valid dataset name`);
    let text: string;
    try {
      text = await readFile(join(root, name, INDEX), 'utf8');
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? success([]) : failure(String(error));
    }
    try {
      return success(z.array(versionSchema).parse(JSON.parse(text)));
    } catch (error) {
      return failure(`the history of ${name} is damaged: ${(error as Error).message}`);
    }
  }

  async function load(name: string, label?: string): Promise<Result<Dataset, string>> {
    const versions = await history(name);
    if (!versions.ok) return versions;
    const version = label === undefined ? versions.value.at(-1) : versions.value.find((each) => each.label === label);
    if (!version) return failure(`dataset ${name} has no version ${label ?? 'registered'}`);
    const loaded = await loadDataset(join(root, name, `${version.label}.json`));
    if (!loaded.ok) return loaded;
    if (checksum(serialiseCases(loaded.value.cases)) !== version.checksum) {
      return failure(`${name}@${version.label}: checksum mismatch, the version was changed after registration`);
    }
    return success({ name, version: version.label, cases: loaded.value.cases });
  }

  async function register({ name, cases }: Dataset, label: string, changelog: string): Promise<Result<DatasetVersion, string>> {
    if (!SAFE_NAME.test(label) || `${label}.json` === INDEX) return failure(`"${label}" is not a valid version label`);
    if (changelog.trim() === '') return failure('a version needs a changelog');
    const versions = await history(name);
    if (!versions.ok) return versions;
    if (versions.value.some((each) => each.label === label)) return failure(`version ${label} of ${name} already exists`);
    const content = serialiseCases(cases);
    const version = { label, changelog, caseCount: cases.length, createdAt: new Date().toISOString(), checksum: checksum(content) };
    await mkdir(join(root, name), { recursive: true });
    await writeFile(join(root, name, `${label}.json`), `${content}\n`, { flag: 'wx' });
    await writeFile(join(root, name, INDEX), `${JSON.stringify([...versions.value, version], null, 2)}\n`);
    return success(version);
  }

  const source: DatasetSource = async (reference) => {
    if (!reference.startsWith(REFERENCE_PREFIX)) return loadDataset(reference);
    const [name = '', label] = reference.slice(REFERENCE_PREFIX.length).split('@');
    return load(name, label);
  };

  return { history, load, register, source };
}
