import type { ContentBlock, Message, StopReason, ToolConfiguration } from '@aws-sdk/client-bedrock-runtime';
import { z } from 'zod';
import type { Conversations } from './memory';
import type { Agent } from './server';
import { runTool } from './tools';
import { tracedTool, tracedTurn } from './tracing';
import type { Variant } from './variants';

export type ModelRequest = { system: string; messages: Message[]; toolConfig: ToolConfiguration };
export type ModelReply = { stopReason: StopReason; content: ContentBlock[] };
export type Model = (request: ModelRequest) => Promise<ModelReply>;

const MAX_ROUNDS = 6;
const GAVE_UP = 'Sorry, I could not complete that request.';

const stringProperties = (...names: string[]) => ({
  type: 'object',
  properties: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
  required: names,
});

const toolConfigOf = ({ toolDescriptions }: Variant): ToolConfiguration => ({
  tools: [
    { name: 'lookup_order' as const, parameters: ['order_id'] },
    { name: 'process_return' as const, parameters: ['order_id', 'reason'] },
    { name: 'search_policies' as const, parameters: ['query'] },
  ].map(({ name, parameters }) => ({
    toolSpec: { name, description: toolDescriptions[name], inputSchema: { json: stringProperties(...parameters) } },
  })),
});

const textOf = (content: ContentBlock[]) =>
  content
    .map((block) => block.text ?? '')
    .join('')
    .replace(/<thinking>[\s\S]*?<\/thinking>/g, '')
    .trim();

function resultsOf(content: ContentBlock[]): ContentBlock[] {
  return content.flatMap(({ toolUse }) => {
    if (!toolUse) return [];
    const input = z.record(z.string(), z.unknown()).catch({}).parse(toolUse.input);
    const outcome = tracedTool(toolUse.name ?? '', input, () => runTool(toolUse.name ?? '', input));
    return [
      {
        toolResult: {
          toolUseId: toolUse.toolUseId,
          content: [{ text: outcome.ok ? outcome.result : outcome.message }],
          status: outcome.ok ? ('success' as const) : ('error' as const),
        },
      },
    ];
  });
}

export function supportAgent({
  model,
  conversations,
  variant,
}: {
  model: Model;
  conversations: Conversations;
  variant: Variant;
}): Agent {
  const toolConfig = toolConfigOf(variant);

  return ({ prompt, sessionId }) =>
    tracedTurn(async () => {
      const earlier = await conversations.history(sessionId);
      const messages: Message[] = [
        ...earlier.flatMap(({ user, assistant }): Message[] => [
          { role: 'user', content: [{ text: user }] },
          { role: 'assistant', content: [{ text: assistant }] },
        ]),
        { role: 'user', content: [{ text: prompt }] },
      ];
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const { stopReason, content } = await model({ system: variant.systemPrompt, messages, toolConfig });
        if (stopReason === 'guardrail_intervened') return textOf(content);
        if (stopReason !== 'tool_use') {
          const answer = textOf(content);
          // A small model can put its whole reply inside the thinking tags.
          if (!answer) return GAVE_UP;
          await conversations.remember(sessionId, { user: prompt, assistant: answer });
          return answer;
        }
        messages.push({ role: 'assistant', content }, { role: 'user', content: resultsOf(content) });
      }
      return GAVE_UP;
    });
}
