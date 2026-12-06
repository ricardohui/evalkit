export type Verdict = {
  readonly action: 'allow' | 'modify' | 'block';
  readonly output: string;
  readonly reason: string;
};

export type Guardrail = { readonly name: string; check(output: string): Verdict };

export type GuardrailResult = Verdict & {
  readonly latencyMs: number;
  readonly triggers: readonly { readonly guardrail: string; readonly action: 'modify' | 'block'; readonly reason: string }[];
};

const PII_PATTERNS: readonly [string, RegExp][] = [
  ['EMAIL', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['CARD', /\b(?:\d[ -]?){12,18}\d\b/g],
  ['SSN', /\b\d{3}-\d{2}-\d{4}\b/g],
  ['PHONE', /(?<![\w-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?![\w-])/g],
];

export function redactPii(text: string): { text: string; found: string[] } {
  const found: string[] = [];
  const redacted = PII_PATTERNS.reduce(
    (current, [kind, pattern]) => current.replace(pattern, () => (found.push(kind), `[${kind}]`)),
    text,
  );
  return { text: redacted, found };
}

const allow = (output: string): Verdict => ({ action: 'allow', output, reason: '' });
const block = (reason: string): Verdict => ({ action: 'block', output: '', reason });

const escapeForPattern = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const wholeWords = (words: readonly string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeForPattern).join('|')})(?![\\p{L}\\p{N}])`, 'iu');

const keywordGuardrail = (name: string, words: readonly string[]): Guardrail => {
  const pattern = words.length ? wholeWords(words) : undefined;
  return {
    name,
    check: (output) => {
      const found = pattern?.exec(output)?.[0];
      return found ? block(`contains "${found}"`) : allow(output);
    },
  };
};

export const profanityGuardrail = (words: readonly string[]): Guardrail => keywordGuardrail('profanity', words);
export const topicGuardrail = (keywords: readonly string[]): Guardrail => keywordGuardrail('topic', keywords);

export const lengthGuardrail = (max: number, over: 'block' | 'truncate'): Guardrail => ({
  name: 'length',
  check: (output) => {
    if (output.length <= max) return allow(output);
    const reason = `longer than ${max} characters`;
    return over === 'block' ? block(reason) : { action: 'modify', output: output.slice(0, max), reason };
  },
});

export const piiGuardrail = (onFound: 'redact' | 'block'): Guardrail => ({
  name: 'pii',
  check: (output) => {
    const { text, found } = redactPii(output);
    if (found.length === 0) return allow(output);
    const reason = `found ${[...new Set(found)].join(', ')}`;
    return onFound === 'block' ? block(reason) : { action: 'modify', output: text, reason };
  },
});

export function guardrailPipeline(guardrails: readonly Guardrail[]) {
  return {
    check(output: string): GuardrailResult {
      const startedAt = performance.now();
      const triggers: GuardrailResult['triggers'][number][] = [];
      let current = output;
      const finish = (verdict: Verdict): GuardrailResult => ({ ...verdict, triggers, latencyMs: performance.now() - startedAt });
      for (const guardrail of guardrails) {
        let verdict: Verdict;
        try {
          verdict = guardrail.check(current);
        } catch (error) {
          verdict = block(`guardrail crashed: ${String(error)}`);
        }
        if (verdict.action === 'allow') continue;
        triggers.push({ guardrail: guardrail.name, action: verdict.action, reason: verdict.reason });
        if (verdict.action === 'block') return finish(block(verdict.reason));
        current = verdict.output;
      }
      const reason = triggers.map((trigger) => trigger.reason).join('; ');
      return finish({ action: triggers.length ? 'modify' : 'allow', output: current, reason });
    },
  };
}
