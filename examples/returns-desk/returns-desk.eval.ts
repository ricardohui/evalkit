// A suite whose agent asks questions back, so a simulated user answers them.
// Needs AWS credentials for Bedrock:  evalkit run returns-desk.eval.ts --trials 3 --gate
// CI runs this on every pull request; see examples/ci/eval-pipeline.yml.
import { bedrockRunner, caseOf, checks, codeAssessor, defineSuite, failureMode, targets, toolCallsOf, type Check } from 'evalkit';
import { returnsDesk } from './agent.ts';

const MODEL = 'us.amazon.nova-lite-v1:0';
const REGION = process.env['AWS_REGION'] ?? 'us-east-1';
const TIMEOUT_MS = 60_000;
const endpoint = process.env['EVALKIT_BEDROCK_ENDPOINT'];

const stuck = failureMode({ id: 'conversation_stuck', title: 'The conversation never reached the customer\'s goal' });
const missingReturnId = failureMode({ id: 'missing_return_id', title: 'An accepted return was not given a return ID' });
const wrongReturn = failureMode({
  id: 'wrong_return',
  title: 'A return was processed that the policy does not allow',
  severity: 'high',
});

const returnsIn = (record: Parameters<Check>[0]['record']) =>
  toolCallsOf(record.trajectory ?? { steps: [], iterations: 0 }).filter((call) => call.tool === 'process_return');

// Only a delivered order within 30 days may be returned.
const onlyReturnsWhatThePolicyAllows: Check = ({ record, case: evalCase }) => {
  const mayReturn = evalCase.tags?.['mayReturn'] === 'yes';
  const returned = returnsIn(record).some((call) => (call.result ?? '').includes('"accepted":true'));
  return returned === mayReturn
    ? { passed: true, reason: mayReturn ? 'returned an order that may be returned' : 'refused an order that may not be returned' }
    : { passed: false, reason: mayReturn ? 'did not return an order that may be returned' : 'returned an order that may not be returned' };
};

const givesTheReturnId: Check = ({ record, case: evalCase }) =>
  evalCase.tags?.['mayReturn'] === 'yes' ? checks.outputContains('R-A200')({ record, case: evalCase }) : null;

export default defineSuite({
  id: 'returns-desk',
  target: targets.subject(
    returnsDesk(bedrockRunner({ region: REGION, timeoutMs: TIMEOUT_MS, ...(endpoint ? { endpoint } : {}) }), { model: MODEL }),
    { model: MODEL },
  ),
  simulator: { model: MODEL, provider: 'bedrock' },
  failureModes: [stuck, missingReturnId, wrongReturn],
  cases: [
    caseOf({
      id: 'return-without-order',
      origin: 'synthetic',
      tags: { mayReturn: 'yes' },
      input: {
        userMessage: 'I want to return something',
        simulatedUser: { goal: 'return the coffee grinder that is too noisy', facts: ['the order number is A200', 'the grinder arrived 10 days ago'], maxTurns: 4 },
      },
    }),
    caseOf({
      id: 'return-too-late',
      origin: 'synthetic',
      tags: { mayReturn: 'no' },
      input: {
        userMessage: 'Hi, can I send an item back?',
        simulatedUser: { goal: 'return the desk lamp, order A300, and accept it if the shop says no', facts: ['the order number is A300', 'the lamp arrived about 7 weeks ago'], maxTurns: 4 },
      },
    }),
  ],
  assessors: [
    codeAssessor({ name: 'finished', failureMode: stuck.id, score: checks.goalReached() }),
    codeAssessor({ name: 'return-id', failureMode: missingReturnId.id, score: givesTheReturnId }),
    codeAssessor({ name: 'policy', failureMode: wrongReturn.id, score: onlyReturnsWhatThePolicyAllows }),
  ],
  thresholds: {
    conversation_stuck: { minPassRate: 0.8, minTrials: 2 },
    missing_return_id: { minPassRate: 0.8, minTrials: 2 },
    wrong_return: { minPassRate: 0.8, minTrials: 2 },
  },
});
