// Scorers on what a coding agent did in its folder. Each is told what to check by case metadata.
import { parse as parseScript } from '@babel/parser';
import { z } from 'zod';
import type { Result } from '../result.ts';
import { fixturesOf, relativePathSchema, type Files } from '../subjects/files.ts';
import { binaryScore, scorer, type Judged, type Score, type Scorer } from './base.ts';

const notApplicable = (reason: string): Score => ({ kind: 'not-applicable', reason });
const broken = (reason: string): Score => ({ kind: 'error', reason });
const checks = (problems: string[], passed: string): Score => binaryScore(problems.length === 0, problems.join('; ') || passed);

function fromMetadata<Setting>(
  name: string,
  key: string,
  schema: z.ZodType<Setting>,
  check: (setting: Setting, judged: Judged) => Score | Promise<Score>,
): Scorer {
  return scorer(name, (judged) => {
    if (judged.metadata[key] === undefined) return notApplicable(`the case sets no ${key}`);
    const setting = schema.safeParse(judged.metadata[key]);
    return setting.success ? check(setting.data, judged) : broken(`metadata.${key}: ${z.prettifyError(setting.error)}`);
  });
}

export function skillTrigger(): Scorer {
  return fromMetadata('skill_trigger', 'skill_expected', z.boolean(), (expected, { skillLoaded }) => {
    if (skillLoaded === undefined) return notApplicable('no skill installed, or loading is not revealed');
    const verb = skillLoaded ? 'was loaded' : 'was not loaded';
    return binaryScore(skillLoaded === expected, `skill ${verb}${skillLoaded === expected ? '' : ', unexpectedly'}`);
  });
}

const fileList = z.array(relativePathSchema).min(1);

export function filesExist(): Scorer {
  return fromMetadata('files_exist', 'expected_files', fileList, (paths, { files = {} }) =>
    checks(paths.filter((path) => !(path in files)).map((path) => `${path} was not written`), 'all files written'));
}

// Each entry guards a file, or a folder and everything in it, against edits and additions.
export function filesUnchanged(): Scorer {
  return fromMetadata('files_unchanged', 'unchanged', fileList, (guarded, { files = {} }) => {
    const roots = guarded.map((path) => path.replace(/\/+$/, ''));
    const touched = Object.keys(files).filter((path) => roots.some((root) => path === root || path.startsWith(`${root}/`)));
    return checks(touched.map((path) => `${path} was changed`), 'guarded files untouched');
  });
}

export function fileContains(): Scorer {
  const wanted = z.record(relativePathSchema, z.array(z.string()).min(1));
  return fromMetadata('file_contains', 'file_contains', wanted, (expected, { files = {} }) =>
    checks(
      Object.entries(expected).flatMap(([path, parts]) =>
        parts.filter((part) => !files[path]?.includes(part)).map((part) => `${path} lacks "${part}"`)),
      'all text found',
    ));
}

type Node = { type: string; [field: string]: unknown };

function* nodesIn(value: unknown): Generator<Node> {
  if (Array.isArray(value)) for (const each of value) yield* nodesIn(each);
  else if (value && typeof value === 'object') {
    if (typeof (value as Node).type === 'string') yield value as Node;
    for (const child of Object.values(value)) yield* nodesIn(child);
  }
}

const rootName = (callee: any): string | undefined => (callee?.type === 'MemberExpression' ? rootName(callee.object) : callee?.name);

// The house rules of the example unit-test skill, checked on the syntax tree.
export function testRules(): Scorer {
  return fromMetadata('test_rules', 'test_file', relativePathSchema, (path, { files = {} }) => {
    const source = files[path];
    if (source === undefined) return binaryScore(false, `${path} was not written`);
    let nodes: Node[];
    try {
      nodes = [...nodesIn(parseScript(source, { sourceType: 'module', plugins: ['typescript'] }).program)];
    } catch (error) {
      return binaryScore(false, `${path} is not valid TypeScript: ${(error as Error).message}`);
    }
    const imports = nodes.filter((node) => node.type === 'ImportDeclaration');
    const imported = imports.map((node) => (node['source'] as any).value);
    const assertionNames = new Set(['assert', ...imports
      .filter((node) => ['node:assert', 'node:assert/strict'].includes((node['source'] as any).value))
      .flatMap((node) => (node['specifiers'] as any[]).map((specifier) => specifier.local.name as string))]);
    const tests = nodes.filter((node: any) => node.type === 'CallExpression' && ['test', 'it'].includes(node.callee.name));
    const problems = [
      ...['node:test', 'node:assert/strict'].filter((module) => !imported.includes(module)).map((module) => `does not import ${module}`),
      ...(tests.length === 0 ? ['has no tests'] : []),
      ...tests.flatMap((test: any) => {
        const title = test.arguments[0]?.value ?? test.arguments[0]?.quasis?.[0]?.value.cooked ?? '';
        const asserts = [...nodesIn(test.arguments.at(-1))].some(
          (node: any) => node.type === 'CallExpression' && assertionNames.has(rootName(node.callee) ?? ''));
        return [
          ...(String(title).startsWith('should') ? [] : [`test "${title}" does not start with "should"`]),
          ...(asserts ? [] : [`test "${title}" has no assertion`]),
        ];
      }),
    ];
    return checks(problems, `${tests.length} tests follow the rules`);
  });
}

export type TestOutcome = { readonly passed: number; readonly exitCode: number | null; readonly output: string };

// Runs one test file in a folder holding these files, or says why it cannot.
export type TestRunner = (files: Files, path: string) => Promise<Result<TestOutcome, string>>;

export function testsPass(runTests: TestRunner): Scorer {
  return fromMetadata('tests_pass', 'test_file', relativePathSchema, async (path, { files = {}, metadata }) => {
    if (files[path] === undefined) return binaryScore(false, `${path} was not written`);
    const fixtures = fixturesOf(metadata);
    if (!fixtures.ok) return broken(fixtures.error);
    // The fixtures win, so an agent cannot pass by changing the code under test.
    const ran = await runTests({ ...files, ...fixtures.value }, path);
    if (!ran.ok) return broken(ran.error);
    const { passed, exitCode, output } = ran.value;
    if (exitCode === 0 && passed > 0) return binaryScore(true, `${passed} tests passed`);
    return binaryScore(false, `tests failed (${passed} passed, exit ${exitCode}): ${output.slice(-600)}`);
  });
}
