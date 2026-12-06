// A real conversation: `claude` headless is the returns desk, another `claude` plays the customer.
// It costs a few cents:  evalkit run conversation.eval.ts --config evalkit.config.json
import { caseOf, checks, codeAssessor, defineSuite, failureMode, targets } from 'evalkit';

const MODEL = 'claude-haiku-5-5';

// Headless claude runs restricted, so it ignores a CLAUDE.md in the repo: the role goes in here.
const INSTRUCTIONS = `You are the returns desk of an online shop, talking to a customer. Orders are in orders.json.
- If the customer has not said which order they mean, ask for the order number and wait for the answer. Do not read orders.json before you know the order.
- Once you know the order, check in orders.json that it was delivered within the last 30 days.
- If it can be returned, write returns.json containing {"orderId": "<id>", "returnId": "R-<id>"}, then tell the customer the return ID.
- If it cannot be returned, say why and write nothing.
- Keep every reply short.`;

const stuck = failureMode({ id: 'conversation_stuck', title: 'The conversation never reached the customer\'s goal' });
const noReturn = failureMode({ id: 'return_not_recorded', title: 'The agent did not record the return for the order the customer named' });

export default defineSuite({
  id: 'claude-conversation',
  target: targets.headlessAgent({ harness: 'claude', model: MODEL, repoDir: 'repo', instructions: INSTRUCTIONS, maxBudgetUsdPerRun: 0.05 }),
  simulator: { model: MODEL, provider: 'claude' },
  failureModes: [stuck, noReturn],
  cases: [
    caseOf({
      id: 'return-without-order',
      origin: 'synthetic',
      input: {
        userMessage: 'I want to return something',
        simulatedUser: { goal: 'return the coffee grinder', facts: ['the order number is A200'], maxTurns: 4 },
      },
    }),
  ],
  assessors: [
    codeAssessor({ name: 'finished', failureMode: stuck.id, score: checks.goalReached() }),
    codeAssessor({ name: 'recorded', failureMode: noReturn.id, score: checks.fileContains({ 'returns.json': ['A200'] }) }),
  ],
  thresholds: { conversation_stuck: { minPassRate: 1 }, return_not_recorded: { minPassRate: 1 } },
});
