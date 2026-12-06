import { createHash } from 'node:crypto';
import { z } from 'zod';
import { askJudge, type JudgeBackend } from '../scorers/ask-judge.ts';
import type { Score } from '../scorers/base.ts';
import type { FailureMode } from './define.ts';
import { filesText, type Shown } from './validation/evidence.ts';
import type { Example } from './validation/examples.ts';

const reply = z.object({ reasoning: z.string().min(1), answer: z.enum(['Pass', 'Fail']) });

const UNREADABLE = 'judge reply';

const instructionsFor = (mode: FailureMode, examples: readonly Example[]) => [
  `Judge one thing only: ${mode.title}.`,
  `Fail means: ${mode.fail}`,
  `Pass means: ${mode.pass}`,
  ...(examples.length ? ['Blocks named example show earlier work a person judged; the name carries their verdict.'] : []),
  'Reply with JSON only: {"reasoning": "<one or two sentences>", "answer": "Pass" or "Fail"}',
];

const exampleText = ({ request, output, files }: Shown) =>
  [`Request: ${request}`, `Answer: ${output}`, ...(files ? [`Files:\n${filesText(files)}`] : [])].join('\n');

const exampleBlocks = (examples: readonly Example[]) =>
  Object.fromEntries(examples.map((example, index) =>
    [`example${index + 1}-judged-${example.verdict === 'pass' ? 'Pass' : 'Fail'}`, exampleText(example)]));

// Changes whenever the judge would be asked something different.
export const promptHash = (mode: FailureMode, examples: readonly Example[]) =>
  createHash('sha256')
    .update(JSON.stringify([instructionsFor(mode, examples), exampleBlocks(examples)]))
    .digest('hex');

export async function judge(
  backend: JudgeBackend,
  mode: FailureMode,
  seen: Shown,
  examples: readonly Example[] = [],
): Promise<Score> {
  const ask = () =>
    askJudge(backend, {
      instructions: instructionsFor(mode, examples),
      data: {
        ...exampleBlocks(examples),
        reference: seen.reference,
        passages: seen.contexts?.join('\n'),
        request: seen.request,
        answer: seen.output,
        files: seen.files ? filesText(seen.files) : undefined,
      },
      replyShape: reply,
      toScore: ({ answer, reasoning }) => {
        const passed = answer === 'Pass';
        return { kind: 'scored', value: passed ? 1 : 0, passed, reason: reasoning };
      },
    });
  const first = await ask();
  if (first.kind !== 'error' || !first.reason.startsWith(UNREADABLE)) return first;
  const second = await ask();
  return { ...second, modelCalls: [...(first.modelCalls ?? []), ...(second.modelCalls ?? [])] };
}
