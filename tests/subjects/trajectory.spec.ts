import { describe, expect, it } from 'vitest';
import { InfrastructureError, recordTrajectory, trajectorySchema } from '../../src/subjects/trajectory.ts';

describe('trajectory recorder', () => {
  it('records calls, results, failures and iterations in the documented format', async () => {
    const recorder = recordTrajectory();
    const double = recorder.tool('double', async ({ n }: { n: number }) => n * 2);
    const broken = recorder.tool('broken', async (_: object) => {
      throw new Error('bad id');
    });
    const offline = recorder.tool('offline', async (_: object) => {
      throw new InfrastructureError('503');
    });

    recorder.iteration();
    await expect(double({ n: 2 })).resolves.toBe(4);
    await expect(broken({})).rejects.toThrow('bad id');
    await expect(offline({})).rejects.toThrow('503');

    const trajectory = recorder.trajectory();
    expect(trajectorySchema.parse(trajectory)).toEqual(trajectory);
    expect(trajectory).toMatchObject({
      iterations: 1,
      steps: [
        { tool: 'double', arguments: { n: 2 }, result: '4' },
        { tool: 'broken', error: { origin: 'agent', message: 'bad id' } },
        { tool: 'offline', error: { origin: 'infrastructure' } },
      ],
    });
  });
});
