// The file tools a Bedrock agent works with, confined to one folder. They never follow a path
// out of it: not with .., an absolute path or a symbolic link.
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';

const MAX_FILE_BYTES = 100_000;
const MAX_SCANNED_FILES = 2000;
const MAX_LISTED = 200;
const MAX_MATCHES = 100;
const MAX_LINE_CHARACTERS = 200;
const IGNORED_FOLDERS = new Set(['node_modules', '.git']);

export type ToolOutcome = { readonly text: string; readonly isError: boolean };
export type ToolDefinition = { readonly name: string; readonly description: string; readonly inputSchema: object };

const done = (text: string): ToolOutcome => ({ text, isError: false });
const refused = (text: string): ToolOutcome => ({ text, isError: true });

const pathOnly = z.object({ path: z.string().min(1) });
const writing = z.object({ path: z.string().min(1), content: z.string() });
const editing = z.object({ path: z.string().min(1), old: z.string().min(1), new: z.string() });
const globbing = z.object({ pattern: z.string().min(1) });
const searching = z.object({ pattern: z.string().min(1) });

const stringProperty = (description: string) => ({ type: 'string', description });
const schemaOf = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties) });

export const fileToolDefinitions: readonly ToolDefinition[] = [
  { name: 'Read', description: 'Read a file in the working folder. Lines come back numbered.', inputSchema: schemaOf({ path: stringProperty('Path relative to the working folder') }) },
  { name: 'Write', description: 'Create a file, or replace it, with the given content.', inputSchema: schemaOf({ path: stringProperty('Path relative to the working folder'), content: stringProperty('The whole new content') }) },
  { name: 'Edit', description: 'Replace text that occurs exactly once in a file.', inputSchema: schemaOf({ path: stringProperty('Path relative to the working folder'), old: stringProperty('The exact text to replace'), new: stringProperty('The replacement') }) },
  { name: 'Glob', description: 'List files whose path matches a pattern such as src/*.ts or **/*.spec.ts.', inputSchema: schemaOf({ pattern: stringProperty('Glob pattern') }) },
  { name: 'Grep', description: 'Search file contents with a regular expression. Returns path:line:text.', inputSchema: schemaOf({ pattern: stringProperty('Regular expression') }) },
];

const isInside = (root: string, path: string) => path === root || path.startsWith(root + sep);

async function nearestExistingRealPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return nearestExistingRealPath(dirname(path));
  }
}

export function workspaceTools(folder: string) {
  const rootPromise = realpath(folder);

  async function inside(path: string): Promise<string | undefined> {
    const root = await rootPromise;
    const target = resolve(root, path);
    if (!isInside(root, target)) return undefined;
    return isInside(root, await nearestExistingRealPath(target)) ? target : undefined;
  }

  async function files(): Promise<string[]> {
    const root = await rootPromise;
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
      .filter((path) => !path.split(sep).some((part) => IGNORED_FOLDERS.has(part)))
      .sort()
      .slice(0, MAX_SCANNED_FILES);
  }

  const read = async ({ path }: z.infer<typeof pathOnly>): Promise<ToolOutcome> => {
    const target = await inside(path);
    if (target === undefined) return refused(`${path} is outside the working folder`);
    try {
      if ((await stat(target)).size > MAX_FILE_BYTES) return refused(`${path} is larger than ${MAX_FILE_BYTES} bytes`);
      const content = await readFile(target, 'utf8');
      return done(content.split('\n').map((line, index) => `${index + 1}\t${line}`).join('\n'));
    } catch {
      return refused(`cannot read ${path}`);
    }
  };

  const write = async ({ path, content }: z.infer<typeof writing>): Promise<ToolOutcome> => {
    const target = await inside(path);
    if (target === undefined) return refused(`${path} is outside the working folder`);
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) return refused(`content is larger than ${MAX_FILE_BYTES} bytes`);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
    return done(`wrote ${path}`);
  };

  const edit = async ({ path, old, new: replacement }: z.infer<typeof editing>): Promise<ToolOutcome> => {
    const target = await inside(path);
    if (target === undefined) return refused(`${path} is outside the working folder`);
    let content: string;
    try {
      content = await readFile(target, 'utf8');
    } catch {
      return refused(`cannot read ${path}`);
    }
    const occurrences = content.split(old).length - 1;
    if (occurrences === 0) return refused(`the text to replace was not found in ${path}`);
    if (occurrences > 1) return refused(`the text to replace occurs ${occurrences} times in ${path}; include more around it`);
    await writeFile(target, content.replace(old, () => replacement));
    return done(`edited ${path}`);
  };

  const glob = async ({ pattern }: z.infer<typeof globbing>): Promise<ToolOutcome> => {
    const matcher = globToRegExp(pattern);
    const found = (await files()).filter((path) => matcher.test(path.split(sep).join('/'))).slice(0, MAX_LISTED);
    return done(found.length === 0 ? 'no files match' : found.join('\n'));
  };

  const grep = async ({ pattern }: z.infer<typeof searching>): Promise<ToolOutcome> => {
    let expression: RegExp;
    try {
      expression = new RegExp(pattern);
    } catch {
      return refused(`${pattern} is not a regular expression`);
    }
    const root = await rootPromise;
    const matches: string[] = [];
    for (const path of await files()) {
      if (matches.length >= MAX_MATCHES) break;
      if ((await stat(join(root, path))).size > MAX_FILE_BYTES) continue;
      (await readFile(join(root, path), 'utf8')).split('\n').forEach((line, index) => {
        if (matches.length < MAX_MATCHES && expression.test(line)) matches.push(`${path}:${index + 1}:${line.slice(0, MAX_LINE_CHARACTERS)}`);
      });
    }
    return done(matches.length === 0 ? 'no matches' : matches.join('\n'));
  };

  const tools: Record<string, (input: unknown) => Promise<ToolOutcome>> = {
    Read: tool('Read', pathOnly, read),
    Write: tool('Write', writing, write),
    Edit: tool('Edit', editing, edit),
    Glob: tool('Glob', globbing, glob),
    Grep: tool('Grep', searching, grep),
  };

  return {
    definitions: fileToolDefinitions,
    call: async (name: string, input: unknown): Promise<ToolOutcome> => tools[name]?.(input) ?? refused(`no tool named ${name}`),
  };
}

function tool<Input>(name: string, schema: z.ZodType<Input>, run: (input: Input) => Promise<ToolOutcome>) {
  return async (input: unknown): Promise<ToolOutcome> => {
    const parsed = schema.safeParse(input);
    return parsed.success ? run(parsed.data) : refused(`invalid arguments for ${name}: ${z.prettifyError(parsed.error)}`);
  };
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const expression = escaped
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '\u0001')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000/g, '(?:.*/)?')
    .replace(/\u0001/g, '.*');
  return new RegExp(`^${expression}$`);
}
