import { z } from 'zod';

const toolCallSchema = z.object({
  type: z.literal('tool_call'),
  tool: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()),
  result: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
  error: z.object({ message: z.string(), origin: z.enum(['agent', 'infrastructure']) }).optional(),
});

const messageSchema = z.object({ type: z.enum(['thought', 'response', 'user']), content: z.string() });

export const trajectorySchema = z.object({
  steps: z.array(z.discriminatedUnion('type', [toolCallSchema, messageSchema])),
  iterations: z.number().int().nonnegative(),
  availableTools: z.array(z.string()).optional(),
});

export type Trajectory = z.infer<typeof trajectorySchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;

export const toolCallsOf = (trajectory: Trajectory): ToolCall[] =>
  trajectory.steps.filter((step): step is ToolCall => step.type === 'tool_call');

export class InfrastructureError extends Error {}

const asText = (value: unknown) => (typeof value === 'string' ? value : (JSON.stringify(value) ?? ''));

export function recordTrajectory({ availableTools }: { availableTools?: string[] } = {}) {
  const steps: Trajectory['steps'] = [];
  let iterations = 0;
  return {
    iteration: () => void iterations++,
    thought: (content: string) => void steps.push({ type: 'thought', content }),
    response: (content: string) => void steps.push({ type: 'response', content }),
    tool<Arguments extends object, Returned>(name: string, execute: (args: Arguments) => Returned | Promise<Returned>) {
      return async (args: Arguments): Promise<Returned> => {
        const call: ToolCall = { type: 'tool_call', tool: name, arguments: { ...(args as Record<string, unknown>) } };
        steps.push(call);
        const startedAt = performance.now();
        try {
          const returned = await execute(args);
          call.result = asText(returned);
          return returned;
        } catch (error) {
          call.error = {
            message: error instanceof Error ? error.message : String(error),
            origin: error instanceof InfrastructureError ? 'infrastructure' : 'agent',
          };
          throw error;
        } finally {
          call.latencyMs = performance.now() - startedAt;
        }
      };
    },
    trajectory: (): Trajectory => ({ steps: [...steps], iterations, ...(availableTools ? { availableTools } : {}) }),
  };
}
