import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import type { Model } from './agent';

const MAX_TOKENS = 1024;

export function bedrockModel(
  { modelId, guardrail }: { modelId: string; guardrail?: { id: string; version: string } },
  client = new BedrockRuntimeClient({}),
): Model {
  return async ({ system, messages, toolConfig }) => {
    const reply = await client.send(
      new ConverseCommand({
        modelId,
        system: [{ text: system }],
        messages,
        toolConfig,
        inferenceConfig: { temperature: 0, maxTokens: MAX_TOKENS },
        ...(guardrail
          ? { guardrailConfig: { guardrailIdentifier: guardrail.id, guardrailVersion: guardrail.version } }
          : {}),
      }),
    );
    return { stopReason: reply.stopReason ?? 'end_turn', content: reply.output?.message?.content ?? [] };
  };
}
