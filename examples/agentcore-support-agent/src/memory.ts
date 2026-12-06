import { BedrockAgentCoreClient, CreateEventCommand, ListEventsCommand } from '@aws-sdk/client-bedrock-agentcore';

export type Exchange = { readonly user: string; readonly assistant: string };

export type Conversations = {
  history(sessionId: string): Promise<Exchange[]>;
  remember(sessionId: string, exchange: Exchange): Promise<void>;
};

export function inMemoryConversations(): Conversations {
  const sessions = new Map<string, Exchange[]>();
  return {
    history: async (sessionId) => [...(sessions.get(sessionId) ?? [])],
    remember: async (sessionId, exchange) => void sessions.set(sessionId, [...(sessions.get(sessionId) ?? []), exchange]),
  };
}

// The example has no sign-in, so every conversation belongs to one actor and is separated by session.
const ACTOR_ID = 'customer';
const HISTORY_LIMIT = 20;

export function agentCoreConversations(memoryId: string, client = new BedrockAgentCoreClient({})): Conversations {
  return {
    async history(sessionId) {
      const { events = [] } = await client.send(
        new ListEventsCommand({ memoryId, actorId: ACTOR_ID, sessionId, includePayloads: true, maxResults: HISTORY_LIMIT }),
      );
      return events
        .sort((a, b) => a.eventTimestamp!.getTime() - b.eventTimestamp!.getTime())
        .map((event) => {
          const said = (role: string) =>
            event.payload?.find((item) => item.conversational?.role === role)?.conversational?.content?.text ?? '';
          return { user: said('USER'), assistant: said('ASSISTANT') };
        });
    },
    async remember(sessionId, { user, assistant }) {
      await client.send(
        new CreateEventCommand({
          memoryId,
          actorId: ACTOR_ID,
          sessionId,
          eventTimestamp: new Date(),
          payload: [
            { conversational: { role: 'USER', content: { text: user } } },
            { conversational: { role: 'ASSISTANT', content: { text: assistant } } },
          ],
        }),
      );
    },
  };
}
