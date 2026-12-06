import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { multiTurnCoherence, taskCompletion, toolCorrectness, trajectoryEfficiency } from '../scorers/agent.ts';
import { answerCompleteness, contextRecall, contextRelevance, declines, faithfulness } from '../scorers/retrieval.ts';
import type { JudgeBackend } from '../scorers/ask-judge.ts';
import { consensusJudge, DEFAULT_RUBRIC, lengthNormalised, llmJudge, rubricSchema } from '../scorers/llm-judge.ts';
import { failure, success, type Result } from '../result.ts';
import type { Scorer } from '../scorers/base.ts';
import { jsonSyntax, typeScriptSyntax } from '../scorers/code.ts';
import { containsAny, lengthRange, noForbiddenContent } from '../scorers/constraints.ts';
import { runNodeTests } from '../sandbox/node-tests.ts';
import { fileContains, filesExist, filesUnchanged, skillTrigger, testRules, testsPass } from '../scorers/workspace.ts';
import { contains, containsAll, exactMatch, levenshteinSimilarity, regexMatch } from '../scorers/deterministic.ts';
import { jsonMatch, jsonSchemaValid } from '../scorers/structural.ts';

const judgeFile = rubricSchema.partial({ criteria: true }).extend({
  models: z.array(z.string().min(1)).min(1).optional(),
  lengthPenalty: z.boolean().default(false),
});

async function judgeFrom(path: string, { runner, model }: JudgeBackend): Promise<Result<Scorer, string>> {
  let document: unknown = {};
  if (path !== '') {
    try {
      document = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      return failure(`cannot read rubric ${path}: ${(error as Error).message}`);
    }
  }
  const parsed = judgeFile.safeParse(document);
  if (!parsed.success) return failure(`${path}: ${z.prettifyError(parsed.error)}`);
  const { models = [model], lengthPenalty, criteria = DEFAULT_RUBRIC.criteria, ...rest } = parsed.data;
  const judges = models.map((each) => {
    const judge = llmJudge({ runner, model: each, rubric: { criteria, ...rest } });
    return lengthPenalty ? lengthNormalised(judge) : judge;
  });
  return success(judges.length === 1 ? judges[0]! : consensusJudge(judges));
}

type Factory = (argument: string) => Result<Scorer, string> | Promise<Result<Scorer, string>>;

const plain = (create: () => Scorer): Factory => () => success(create());

const withArgument = (create: Factory): Factory => (argument) =>
  argument === '' ? failure('needs an argument, as name:argument') : create(argument);

const factories: Record<string, Factory> = {
  exact_match: plain(exactMatch),
  contains: plain(contains),
  contains_all: plain(containsAll),
  levenshtein: plain(levenshteinSimilarity),
  json_match: plain(jsonMatch),
  tool_correctness: plain(() => toolCorrectness()),
  tool_order: plain(() => toolCorrectness({ strictOrder: true })),
  trajectory_efficiency: plain(() => trajectoryEfficiency()),
  context_recall: plain(contextRecall),
  skill_trigger: plain(skillTrigger),
  files_exist: plain(filesExist),
  files_unchanged: plain(filesUnchanged),
  file_contains: plain(fileContains),
  test_rules: plain(testRules),
  tests_pass: plain(() => testsPass(runNodeTests)),
  json_syntax: plain(jsonSyntax),
  typescript_syntax: plain(typeScriptSyntax),
  contains_any: withArgument((list) => success(containsAny(list.split(',')))),
  forbidden: withArgument((list) => success(noForbiddenContent(list.split(',')))),
  regex: withArgument(regexMatch),
  length_max: withArgument((text) => {
    const max = Number(text);
    return Number.isInteger(max) && max >= 0 ? success(lengthRange({ max })) : failure('needs a whole number');
  }),
  json_schema: withArgument(async (path) => {
    try {
      return jsonSchemaValid(JSON.parse(await readFile(path, 'utf8')));
    } catch (error) {
      return failure(`cannot read schema ${path}: ${(error as Error).message}`);
    }
  }),
};

const judgedBy: Record<string, (backend: JudgeBackend) => Factory> = {
  judge: (backend) => (path) => judgeFrom(path, backend),
  context_relevance: (backend) => plain(() => contextRelevance(backend)),
  faithfulness: (backend) => plain(() => faithfulness(backend)),
  answer_completeness: (backend) => plain(() => answerCompleteness(backend)),
  declines: (backend) => plain(() => declines(backend)),
  coherence: (backend) => plain(() => multiTurnCoherence(backend)),
  task_completion: (backend) => plain(() => taskCompletion(backend)),
};

export const SCORER_NAMES = [...Object.keys(factories), ...Object.keys(judgedBy)];

export async function scorerFrom(
  specification: string,
  judgeBackend?: JudgeBackend,
): Promise<Result<Scorer, string>> {
  const required = specification.startsWith('!');
  const [name = '', ...rest] = specification.slice(required ? 1 : 0).split(':');
  const judging = judgeBackend && Object.hasOwn(judgedBy, name) ? judgedBy[name]!(judgeBackend) : undefined;
  const factory = judging ?? (Object.hasOwn(factories, name) ? factories[name] : undefined);
  if (!factory) return failure(`unknown scorer "${name}"; choose from ${SCORER_NAMES.join(', ')}`);
  const built = await factory(rest.join(':'));
  if (!built.ok) return failure(`scorer ${name}: ${built.error}`);
  return success(required ? { ...built.value, required } : built.value);
}
