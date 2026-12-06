import { randomUUID } from 'node:crypto';
import type { AgentRunner } from '../agent-runners/agent-runner.ts';
import { failure, success } from '../result.ts';
import type { Conversation, Subject } from './subject.ts';
import { fixturesOf } from './files.ts';
import { changedFiles, inTemporaryFolder, openTemporaryFolder, writeFiles } from './workspace.ts';

export function codingAgentSubject(runner: AgentRunner, setup: { model: string; skill?: string; instructions?: string; shell?: 'sandboxed' }): Subject {
  return {
    async respond(input, _earlierTurns, metadata = {}) {
      const fixtures = fixturesOf(metadata);
      if (!fixtures.ok) return failure({ detail: fixtures.error });
      return inTemporaryFolder(async (folder) => {
        await writeFiles(folder, fixtures.value);
        const reply = await runner.run({ ...setup, prompt: input, folder });
        if (!reply.ok) return reply;
        return success({ ...reply.value, files: await changedFiles(folder, fixtures.value) });
      });
    },
    async converse(metadata = {}) {
      const fixtures = fixturesOf(metadata);
      if (!fixtures.ok) return failure({ detail: fixtures.error });
      const folder = await openTemporaryFolder();
      await writeFiles(folder.path, fixtures.value);
      const sessionId = randomUUID();
      let turns = 0;
      const conversation: Conversation = {
        async say(message) {
          const reply = await runner.run({
            ...setup, prompt: message, folder: folder.path, session: { id: sessionId, continuing: turns++ > 0 },
          });
          if (!reply.ok) return reply;
          return success({ ...reply.value, files: await changedFiles(folder.path, fixtures.value) });
        },
        end: folder.remove,
      };
      return success(conversation);
    },
  };
}
