import { describe, expect, it } from 'vitest';
import { retrying } from '../../src/model-runners/retrying.ts';
import { aModelAnswering } from '../support/models.ts';

const call = { model: 'm', prompt: 'p' };
const throttled = { kind: 'throttled', detail: 'slow down' } as const;

describe('retrying model runner', () => {
  it('retries transient failures up to the limit', async () => {
    const recovers = aModelAnswering(throttled, throttled, 'ok');
    const gives = aModelAnswering(throttled);

    expect(await retrying(recovers.runner, { retries: 2, delayMs: 0 }).complete(call)).toMatchObject({ ok: true });
    expect(await retrying(gives.runner, { retries: 2, delayMs: 0 }).complete(call)).toMatchObject({ ok: false });
    expect(gives.requests).toHaveLength(3);
  });

  it('does not retry a rejected request', async () => {
    const rejected = aModelAnswering({ kind: 'rejected', detail: 'no such model' });

    await retrying(rejected.runner, { retries: 2, delayMs: 0 }).complete(call);

    expect(rejected.requests).toHaveLength(1);
  });
});
