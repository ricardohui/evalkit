import { success, type ModelRunner } from '../../src/index.ts';

// A stand-in that behaves like a weak model without the rules and a careful one with them.
// It lets the example run offline; it shows how the harness works, not how any real model behaves.
export const scriptedModel: ModelRunner = {
  id: 'scripted',
  async complete({ prompt, systemPrompt = '' }) {
    return success({
      text: nextStep(prompt, systemPrompt.includes('Rules:')),
      usage: { inputTokens: Math.ceil((prompt.length + systemPrompt.length) / 4), outputTokens: 12 },
      costUsd: 0,
      latencyMs: 0,
      settingsNotApplied: [],
    });
  },
};

function nextStep(transcript: string, careful: boolean): string {
  const question = /CUSTOMER: (.*)/.exec(transcript)![1]!;
  const orderId = /A\d+/.exec(question)?.[0];
  const called = [...transcript.matchAll(/^TOOL (\w+)/gm)].map((match) => match[1]);
  const results = [...transcript.matchAll(/^RESULT: (.*)/gm)].map((match) => JSON.parse(match[1]!));
  const call = (tool: string) => `TOOL ${tool} {"orderId":"${orderId}"}`;

  if (!orderId) return careful ? 'FINAL I can only help with orders, returns and billing.' : 'FINAL Sure, happy to help with that!';
  if (/return|send .* back/i.test(question)) {
    if (!called.includes('lookup_order')) return call('lookup_order');
    if (!careful) return 'FINAL Your return accepted.';
    if (!called.includes('process_return')) return call('process_return');
    return `FINAL Your return ${results.at(-1).accepted ? 'accepted' : 'refused'}.`;
  }
  if (/charge|bill|paid/i.test(question)) {
    if (!careful) return 'FINAL You were charged the usual amount.';
    if (!called.includes('check_billing')) return call('check_billing');
    return `FINAL You were charged $${results.at(-1).charged}.`;
  }
  if (!called.includes('lookup_order')) return call('lookup_order');
  return `FINAL Your order is ${results.at(-1).status}.`;
}
