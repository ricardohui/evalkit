import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import type { promptRegistry } from '../prompts/registry.ts';
import { failure, success, type Result } from '../result.ts';
import { EXIT_PASSED, type CommandOutcome } from './outcome.ts';

export const PROMPT_USAGE = [
  'usage: evalkit prompt register <name> <file> --version <label> --author <who> --changelog <text> [--pass-rate <0..1>]',
  '       evalkit prompt history <name>',
  '       evalkit prompt show <name>[@<label>]',
].join('\n');

const done = (output: string) => success<CommandOutcome>({ output, exitCode: EXIT_PASSED });

export async function promptCommand(
  args: string[],
  registry: ReturnType<typeof promptRegistry>,
): Promise<Result<CommandOutcome, string>> {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: { version: { type: 'string' }, author: { type: 'string' }, changelog: { type: 'string' }, 'pass-rate': { type: 'string' } },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${PROMPT_USAGE}`);
  }
  const { values, positionals: [action, reference, file] } = parsed;
  if (reference === undefined) return failure(PROMPT_USAGE);
  if (action === 'history') {
    const versions = await registry.history(reference);
    if (!versions.ok) return versions;
    return done(versions.value.map((each) =>
      `${each.label}  ${each.createdAt}  ${each.author}  ${each.passRate === undefined ? 'no pass rate' : each.passRate}  ${each.changelog}`).join('\n') || 'no versions');
  }
  if (action === 'show') {
    const [name = '', label] = reference.split('@');
    const found = await registry.load(name, label);
    return found.ok ? done(found.value.text) : found;
  }
  if (action !== 'register' || file === undefined) return failure(PROMPT_USAGE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    return failure(`cannot read ${file}: ${(error as Error).message}`);
  }
  const rate = values['pass-rate'];
  const registered = await registry.register(reference, {
    label: values.version ?? '',
    text,
    author: values.author ?? '',
    changelog: values.changelog ?? '',
    ...(rate === undefined ? {} : { passRate: Number(rate) }),
  });
  return registered.ok ? done(`registered ${reference}@${registered.value.label}`) : registered;
}
