// A queue as another producer following the protocol would write it.
export const aForeignItem = (overrides: Record<string, unknown> = {}) => ({
  schema: 'evalkit.review-item/v1',
  itemId: 'q1-1',
  queueId: 'q1',
  task: 'open_coding',
  record: {
    recordId: 'r1/deploy/1',
    caseId: 'deploy',
    output: 'done',
    steps: [
      { kind: 'message', role: 'user', content: 'set up the pipeline' },
      { kind: 'question', content: 'Which cloud?', options: [{ id: 'aws', label: 'AWS' }] },
      { kind: 'answer', content: 'AWS', optionId: 'aws' },
    ],
    artifacts: { 'workflow.yml': 'region: us-east-1', 'commands.tests': { exitCode: 1 } },
    meta: { model: 'm', harness: 'vscode', target: 'skill', versions: {}, trial: 1, latencyMs: 1, turns: 2, hitTurnCap: false },
    traceUrl: 'kept',
  },
  reason: 'random',
  ...overrides,
});
