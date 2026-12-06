// evalkit run support-agent.eval.ts --gate          offline and deterministic
// PROMPT=initial runs the weak prompt.
import { readFileSync } from 'node:fs';
import {
  caseOf, checks, codeAssessor, defineSuite, failureMode, fromScorer, targets, trajectoryEfficiency,
} from 'evalkit';
import { supportAgent } from './agent.ts';
import { IMPROVED_PROMPT, INITIAL_PROMPT } from './prompts.ts';
import { scriptedModel } from './scripted-model.ts';

type Row = { input: string; expected?: string; metadata: { expected_tools?: string[]; category: string } };
const rows: Row[] = JSON.parse(readFileSync(new URL('dataset.json', import.meta.url), 'utf8'));
const systemPrompt = process.env['PROMPT'] === 'initial' ? INITIAL_PROMPT : IMPROVED_PROMPT;

const wrongAnswer = failureMode({ id: 'wrong_answer', title: 'The answer lacks the fact asked for' });
const wrongTools = failureMode({ id: 'wrong_tools', title: 'The agent used the wrong tools', severity: 'high' });
const wastedSteps = failureMode({ id: 'wasted_steps', title: 'The agent took needless steps', severity: 'low' });

const expectedTools = new Map(rows.map((row) => [row.input, row.metadata.expected_tools]));

export default defineSuite({
  id: 'support-agent',
  target: targets.subject(supportAgent(scriptedModel, { model: 'scripted', systemPrompt }), { model: 'scripted' }),
  failureModes: [wrongAnswer, wrongTools, wastedSteps],
  cases: rows.map((row, index) =>
    caseOf({
      id: `${row.metadata.category}-${index + 1}`,
      input: { userMessage: row.input },
      ...(row.expected === undefined ? {} : { reference: row.expected }),
    })),
  assessors: [
    codeAssessor({ name: 'answer', failureMode: wrongAnswer.id, score: checks.outputContains((c) => c.reference) }),
    codeAssessor({ name: 'tools', failureMode: wrongTools.id, score: checks.toolsCalled((c) => expectedTools.get(c.input.userMessage)) }),
    // Any built-in scorer can be used as a check.
    codeAssessor({ name: 'efficiency', failureMode: wastedSteps.id, score: fromScorer(trajectoryEfficiency()) }),
  ],
  thresholds: { wrong_answer: { minPassRate: 0.9 }, wrong_tools: { minPassRate: 0.95 } },
});
