import { access } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { failure, success, type Result } from '../result.ts';
import type { Suite } from './define.ts';

// Lets a Suite file import from "evalkit" wherever it lives.
const LIBRARY = new URL(`../index${extname(import.meta.url)}`, import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'evalkit' ? { url: LIBRARY, shortCircuit: true } : next(specifier, context),
});

const MODEL_ALIAS = /^(sonnet|opus|haiku|fable|default|best|opusplan)$|latest$/;

export type LoadedSuite = { readonly suite: Suite; readonly folder: string; readonly warnings: readonly string[] };

export async function loadSuite(path: string): Promise<Result<LoadedSuite, string>> {
  let suite: Suite | undefined;
  try {
    suite = (await import(pathToFileURL(resolve(path)).href)).default;
  } catch (error) {
    return failure(`cannot load ${path}: ${(error as Error).message}`);
  }
  if (!suite?.id || !suite.target || !suite.cases?.length || !suite.assessors?.length || !suite.failureModes) {
    return failure(`${path} must export default defineSuite({ id, target, cases, failureModes, assessors })`);
  }
  const folder = dirname(resolve(path));
  const problems = problemsIn(suite);
  const { skillDir } = suite.target;
  if (skillDir !== undefined) {
    await access(join(resolve(folder, skillDir), 'SKILL.md')).catch(() => problems.push(`${skillDir} has no SKILL.md`));
  }
  if (problems.length) return failure(`${path}:\n${problems.join('\n')}`);
  const assessed = new Set(suite.assessors.map((each) => each.failureMode));
  const warnings = suite.failureModes
    .filter((mode) => !assessed.has(mode.id))
    .map((mode) => `failure mode ${mode.id} has no assessor`);
  return success({ suite, folder, warnings });
}

const repeated = (values: readonly string[]) => [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];

function problemsIn({ cases, failureModes, assessors, simulator, thresholds = {} }: Suite): string[] {
  const modes = new Map(failureModes.map((mode) => [mode.id, mode]));
  return [
    ...repeated(cases.map((each) => each.id)).map((id) => `two cases have the id ${id}`),
    ...repeated(failureModes.map((each) => each.id)).map((id) => `two failure modes have the id ${id}`),
    ...repeated(assessors.map((each) => each.name)).map((name) => `two assessors are named ${name}`),
    ...repeated(assessors.map((each) => each.failureMode)).map((id) => `two assessors share the failure mode ${id}`),
    ...assessors.flatMap(({ name, kind, failureMode }) => {
      const mode = modes.get(failureMode);
      if (!mode) return [`assessor ${name} names an unknown failure mode ${failureMode}`];
      return kind === 'judge' && !(mode.pass && mode.fail)
        ? [`judge ${name} needs failure mode ${failureMode} to say what pass and fail look like`]
        : [];
    }),
    // An alias can start meaning another model, which would silently void a validation.
    ...assessors.flatMap((each) =>
      each.kind === 'judge' && MODEL_ALIAS.test(each.model)
        ? [`judge ${each.name} needs a full model id, not the alias ${each.model}`]
        : []),
    ...cases.flatMap(({ id, input }) => {
      const { simulatedUser, earlierTurns } = input;
      if (!simulatedUser) return [];
      return [
        ...(simulator ? [] : [`case ${id} has a simulated user, but the suite names no simulator`]),
        ...(earlierTurns ? [`case ${id} cannot have both earlierTurns and a simulatedUser`] : []),
        ...(simulatedUser.maxTurns !== undefined && simulatedUser.maxTurns < 1 ? [`case ${id} needs maxTurns of at least 1`] : []),
      ];
    }),
    ...Object.keys(thresholds).filter((id) => !modes.has(id)).map((id) => `threshold for an unknown failure mode ${id}`),
  ];
}
