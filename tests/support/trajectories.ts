import type { ToolCall, Trajectory } from '../../src/subjects/trajectory.ts';

export const aCall = (tool: string, args: Record<string, unknown> = {}, error?: ToolCall['error']): ToolCall => ({
  type: 'tool_call',
  tool,
  arguments: args,
  result: `${tool} result`,
  ...(error ? { error } : {}),
});

export const aTrajectory = (calls: ToolCall[], iterations = calls.length + 1): Trajectory => ({ steps: calls, iterations });
