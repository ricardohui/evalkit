import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { failure, success, type Result } from '../result.ts';

const SAFE_NAME = /^[A-Za-z0-9][\w.-]*$/;

const filled = z.string().refine((text) => text.trim() !== '', 'must not be blank');

const versionSchema = z.object({
  label: z.string().regex(SAFE_NAME),
  text: filled,
  author: filled,
  changelog: filled,
  passRate: z.number().min(0).max(1).optional(),
  createdAt: z.string(),
});

export type PromptVersion = z.infer<typeof versionSchema>;

export function promptRegistry(root: string) {
  const pathOf = (name: string) => join(root, `${name}.json`);

  async function history(name: string): Promise<Result<PromptVersion[], string>> {
    if (!SAFE_NAME.test(name)) return failure(`"${name}" is not a valid prompt name`);
    try {
      return success(z.array(versionSchema).parse(JSON.parse(await readFile(pathOf(name), 'utf8'))));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return success([]);
      return failure(`cannot read the history of ${name}: ${(error as Error).message}`);
    }
  }

  async function load(name: string, label?: string): Promise<Result<PromptVersion, string>> {
    const versions = await history(name);
    if (!versions.ok) return versions;
    const found = label === undefined ? versions.value.at(-1) : versions.value.find((each) => each.label === label);
    return found ? success(found) : failure(`prompt ${name} has no version ${label ?? 'registered'}`);
  }

  async function register(name: string, version: Omit<PromptVersion, 'createdAt'>): Promise<Result<PromptVersion, string>> {
    const versions = await history(name);
    if (!versions.ok) return versions;
    const parsed = versionSchema.safeParse({ ...version, createdAt: new Date().toISOString() });
    if (!parsed.success) return failure(z.prettifyError(parsed.error));
    if (versions.value.some((each) => each.label === version.label)) return failure(`version ${version.label} of ${name} already exists`);
    await mkdir(root, { recursive: true });
    await writeFile(pathOf(name), `${JSON.stringify([...versions.value, parsed.data], null, 2)}\n`);
    return success(parsed.data);
  }

  return { history, load, register };
}
