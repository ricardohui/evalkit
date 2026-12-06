import { describe, expect, it } from 'vitest';
import { promptRegistry } from '../../src/prompts/registry.ts';
import { temporaryDirectory } from '../support/cli.ts';

describe('prompt registry', () => {
  it('keeps immutable versions with author, changelog and pass rate', async () => {
    const registry = promptRegistry(temporaryDirectory());
    await registry.register('triage', { label: 'v1', text: 'one', author: 'kim', changelog: 'first', passRate: 0.8 });
    await registry.register('triage', { label: 'v2', text: 'two', author: 'kim', changelog: 'second' });

    expect(await registry.load('triage')).toMatchObject({ value: { label: 'v2', text: 'two' } });
    expect(await registry.load('triage', 'v1')).toMatchObject({ value: { text: 'one', passRate: 0.8, author: 'kim' } });
    expect(await registry.history('triage')).toMatchObject({ value: [{ label: 'v1' }, { label: 'v2' }] });
    expect(await registry.register('triage', { label: 'v1', text: 'x', author: 'a', changelog: 'c' })).toMatchObject({ ok: false });
    expect(await registry.register('triage', { label: 'v3', text: 'x', author: ' ', changelog: 'c' })).toMatchObject({ ok: false });
    expect(await registry.load('none')).toMatchObject({ ok: false });
  });
});
