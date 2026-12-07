import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { failure, success, type Result } from '../result.ts';

export type Skill = { readonly name: string; readonly description: string; readonly instructions: string };

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

const fieldOf = (header: string, field: string) => new RegExp(`^${field}:\\s*(.+)$`, 'm').exec(header)?.[1]?.trim();

export async function readSkill(folder: string): Promise<Result<Skill, string>> {
  const file = join(resolve(folder), 'SKILL.md');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return failure(`${folder} has no SKILL.md`);
  }
  const parts = FRONTMATTER.exec(text);
  const name = parts && fieldOf(parts[1]!, 'name');
  const description = parts && fieldOf(parts[1]!, 'description');
  if (!parts || !name || !description) return failure(`${file} needs a header with name and description`);
  return success({ name, description, instructions: parts[2]!.trim() });
}
