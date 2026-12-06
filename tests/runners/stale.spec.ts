import { describe, expect, it } from 'vitest';
import { textReport } from '../../src/reporters/console.ts';
import { success } from '../../src/result.ts';
import { evaluate } from '../../src/runners/base.ts';
import { toolCorrectness } from '../../src/scorers/agent.ts';
import { recordTrajectory } from '../../src/subjects/trajectory.ts';

const cases = ['lookup_order', 'retired_tool'].map((tool) => ({ input: tool, metadata: { expected_tools: [tool] }, tags: [] }));

const run = async (availableTools?: string[]) =>
  evaluate({
    dataset: { name: 'd', cases },
    subject: {
      respond: async () => {
        const recorder = recordTrajectory(availableTools ? { availableTools } : {});
        await recorder.tool('lookup_order', async (_: object) => 'ok')({});
        return success({ output: 'o', trajectory: recorder.trajectory() });
      },
    },
    scorers: [toolCorrectness()],
    passThreshold: 0.7,
  });

describe('stale cases', () => {
  it('excludes and reports a case expecting a tool the agent no longer has', async () => {
    const report = await run(['lookup_order']);

    expect(report).toMatchObject({ total: 1, passed: 1, stale: [{ input: 'retired_tool', missingTools: ['retired_tool'] }] });
    expect(textReport(report)).toContain('STALE retired_tool');
  });

  it('scores every case when the agent does not declare its tools', async () => {
    expect(await run()).toMatchObject({ total: 2, stale: [] });
  });
});
