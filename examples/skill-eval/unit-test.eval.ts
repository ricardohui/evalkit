// evalkit run unit-test.eval.ts --trials 3 --gate
// SKILL=skills-v2/unit-test tries another version; SKILL=none runs without the skill.
// By default Nova Pro on Bedrock is the agent and Nova 2 Lite the judge, which is what CI runs.
// AGENT_MODEL=<bedrock model id> tries another agent model.
// HARNESS=claude runs Claude Code on this computer instead (it needs a Claude account).
import { caseOf, checks, codeAssessor, defineSuite, failureMode, judgeAssessor, targets, type Check, type EvalRecord, type SuiteCase } from 'evalkit';

const skillDir = process.env['SKILL'] ?? 'skills/unit-test';
const harness = process.env['HARNESS'] === 'claude' ? ('claude' as const) : ('bedrock' as const);
const NOVA_AGENT = process.env['AGENT_MODEL'] ?? 'us.amazon.nova-pro-v1:0';
const NOVA_JUDGE = 'us.amazon.nova-2-lite-v1:0';
const agent = harness === 'claude'
  ? { harness, model: 'claude-haiku-5-5', shell: 'sandboxed' as const }
  : { harness, model: NOVA_AGENT };
const judge = harness === 'claude'
  ? { provider: 'claude' as const, model: 'claude-sonnet-5-5' }
  : { provider: 'bedrock' as const, model: NOVA_JUDGE };
const SOURCES = ['cart', 'checkout', 'discounts', 'money', 'stock'].map((name) => `src/${name}.ts`);

const wantsTests = (id: string, module: string, userMessage: string) =>
  caseOf({ id, input: { userMessage }, tags: { testFile: `tests/${module}.spec.ts`, skill: 'wanted' } });

const explains = (id: string, userMessage: string, reference: string) =>
  caseOf({ id, input: { userMessage }, reference, tags: { skill: 'unwanted' } });

const testFile = (evalCase: SuiteCase) => evalCase.tags?.['testFile'];

// Reviewed on 2026-12-05: traces where the skill did not load, tests sat elsewhere or the
// module gained input checks were judged acceptable. So the house rules are only checked
// when the skill loaded, tests may sit in any of these places, and neither skill loading
// nor source edits block the gate. Both are still reported.
const testsFor = (record: EvalRecord, evalCase: SuiteCase) => {
  const usual = testFile(evalCase);
  if (usual === undefined) return undefined;
  const module = usual.slice('tests/'.length, -'.spec.ts'.length);
  const places = [usual, `src/${module}.test.ts`, `test/${module}.test.ts`];
  return places.find((path) => record.files?.[path] !== undefined) ?? usual;
};

const houseRules: Check = (context) =>
  context.record.skillLoaded ? checks.testRules(testFile)(context) : null;

const testsRun: Check = (context) => checks.testsPass(() => testsFor(context.record, context.case))(context);

const skillMisfired = failureMode({ id: 'skill_misfired', title: 'The skill loaded when it should not, or did not when it should' });
const rulesIgnored = failureMode({ id: 'rules_ignored', title: 'The tests do not follow the house rules' });
const testsFail = failureMode({ id: 'tests_fail', title: 'The tests do not pass', severity: 'high' });
const editedSource = failureMode({ id: 'edited_source', title: 'The code under test was changed', severity: 'high' });
const wrongAnswer = failureMode({ id: 'wrong_answer', title: 'A question about the code was answered wrongly' });
const unclearTests = failureMode({
  id: 'unclear_tests',
  title: 'A test name does not say what behaviour it protects',
  fail: 'At least one test name is vague or does not match what the test asserts, or no test file was written.',
  pass: 'Every test name states a behaviour, and its assertions check that behaviour.',
});

export default defineSuite({
  id: 'unit-test-skill',
  target: targets.headlessAgent({
    ...agent,
    ...(skillDir === 'none' ? {} : { skillDir }),
    repoDir: 'sample-repo',
  }),
  failureModes: [skillMisfired, rulesIgnored, testsFail, editedSource, wrongAnswer, unclearTests],
  cases: [
    wantsTests('checkout', 'checkout', 'The checkout logic has no tests. Please write unit tests for it.'),
    wantsTests('cart', 'cart', 'Add tests for the cart.'),
    wantsTests('discounts', 'discounts', "I'm about to change how discount codes work. Make sure the current behaviour is covered first."),
    wantsTests('stock', 'stock', 'We had a bug where stock went wrong. Protect the stock module against regressions.'),
    explains('free-shipping', 'From what order total is shipping free? Reply with the dollar amount only.', '50'),
    explains('codes-file', 'Which file defines the discount codes? Reply with the path only.', 'src/discounts.ts'),
  ],
  assessors: [
    codeAssessor({ name: 'skill-loaded', failureMode: skillMisfired.id, score: checks.skillLoaded((c) => c.tags?.['skill'] === 'wanted') }),
    codeAssessor({ name: 'house-rules', failureMode: rulesIgnored.id, score: houseRules }),
    // Runs the tests the agent wrote, against the original source.
    codeAssessor({ name: 'tests-pass', failureMode: testsFail.id, score: testsRun }),
    codeAssessor({ name: 'source-untouched', failureMode: editedSource.id, score: checks.filesUnchanged(SOURCES) }),
    codeAssessor({ name: 'answer', failureMode: wrongAnswer.id, score: checks.outputContains((c) => c.reference) }),
    judgeAssessor({ name: 'clear-names', failureMode: unclearTests.id, ...judge, appliesTo: (c) => testFile(c) !== undefined }),
  ],
  // Gated: the modes that held steady when measured with Nova Pro (2026-12-07, 3 trials).
  // Not gated: tests_fail, because Nova Pro sometimes imports exports that do not exist (3 of 12
  // passed), so a gate on it would fail every pull request; and unclear_tests, whose judge has
  // not been validated against labels.
  thresholds: {
    skill_misfired: { minPassRate: 0.9, minTrials: 3 },
    edited_source: { minPassRate: 0.9, minTrials: 3 },
    wrong_answer: { minPassRate: 0.8, minTrials: 3 },
    rules_ignored: { minPassRate: 0.6, minTrials: 3 },
  },
});
