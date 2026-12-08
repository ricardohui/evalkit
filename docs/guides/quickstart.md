# Quickstart

1. Install and build (see the README), so that `evalkit` is on your path.
2. Write a suite, `support.eval.ts`. It names what can go wrong (a failure mode), the cases, and a check for each failure mode:

```ts
import { caseOf, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';

const myAgent = async (question: string) => (question.includes('France') ? 'Paris' : 'I do not know');

const wrongAnswer = failureMode({ id: 'wrong_answer', title: 'The answer lacks the fact asked for' });

export default defineSuite({
  id: 'support',
  target: targets.inProcess(myAgent),
  failureModes: [wrongAnswer],
  cases: [caseOf({ id: 'capital', input: { userMessage: 'capital of France?' }, reference: 'Paris' })],
  assessors: [
    codeAssessor({
      name: 'states-the-fact',
      failureMode: wrongAnswer.id,
      score: ({ record, case: evalCase }) => ({
        passed: record.output.text.includes(evalCase.reference ?? ''),
        reason: 'the answer should contain the reference',
      }),
    }),
  ],
  thresholds: { wrong_answer: { minPassRate: 0.9 } },
});
```

3. `evalkit run support.eval.ts --gate`. Each failure mode gets its own pass rate and threshold; exit code 1 means a gate failed.
4. Run each case several times with `--trials 3`, and compare against an earlier result with `--baseline results/<earlier>.json`.
5. Add a judge (`judgeAssessor`) for what code cannot check, once the cheap checks are in place. Judges call a model and cost money, and `evalkit validate-judge` measures one against your own labels before you gate on it.
6. Keep your cases as a versioned dataset (`evalkit dataset register`) and load them with `fromDataset`.

Worked examples with real agents: `examples/skill-eval/` and `examples/agentcore-support-agent/`.
