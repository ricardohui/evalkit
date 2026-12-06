import { describe, expect, it } from 'vitest';
import { guardrailPipeline, lengthGuardrail, piiGuardrail, profanityGuardrail, topicGuardrail, type Guardrail } from '../../src/production/guardrails.ts';

describe('guardrails', () => {
  it('blocks profanity as whole words only', () => {
    const guard = profanityGuardrail(['ass']);

    expect(guard.check('you ASS')).toMatchObject({ action: 'block' });
    expect(guard.check('a classic assessment')).toMatchObject({ action: 'allow' });
  });

  it('blocks or truncates long output', () => {
    expect(lengthGuardrail(5, 'block').check('123456')).toMatchObject({ action: 'block' });
    expect(lengthGuardrail(5, 'truncate').check('123456')).toMatchObject({ action: 'modify', output: '12345' });
  });

  it.each([
    ['mail jo.o+x@example.co.uk now', 'mail [EMAIL] now'],
    ['ring (415) 555-2671 today', 'ring [PHONE] today'],
    ['ssn 078-05-1120.', 'ssn [SSN].'],
    ['card 4111 1111 1111 1111', 'card [CARD]'],
  ])('redacts PII in "%s"', (output, redacted) => {
    expect(piiGuardrail('redact').check(output)).toMatchObject({ action: 'modify', output: redacted });
    expect(piiGuardrail('block').check(output)).toMatchObject({ action: 'block' });
  });

  it('leaves ordinary numbers alone', () => {
    expect(piiGuardrail('redact').check('order 12345 costs 19.99 on 2026-12-03')).toMatchObject({ action: 'allow' });
  });

  it('blocks topic keywords', () => {
    expect(topicGuardrail(['lawsuit']).check('about your Lawsuit')).toMatchObject({ action: 'block' });
  });

  it('passes modified text onward, stops at the first block and records every trigger', () => {
    const seen: string[] = [];
    const spy: Guardrail = { name: 'spy', check: (output) => (seen.push(output), { action: 'allow', output, reason: '' }) };

    const result = guardrailPipeline([piiGuardrail('redact'), spy, topicGuardrail(['refund']), spy]).check('refund to a@b.co');

    expect(seen).toEqual(['refund to [EMAIL]']);
    expect(result).toMatchObject({ action: 'block', output: '', triggers: [{ guardrail: 'pii' }, { guardrail: 'topic' }] });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('blocks when a guardrail crashes', () => {
    const broken: Guardrail = { name: 'broken', check: () => { throw new Error('boom'); } };

    expect(guardrailPipeline([broken]).check('x')).toMatchObject({ action: 'block', output: '', triggers: [{ guardrail: 'broken' }] });
  });
});
