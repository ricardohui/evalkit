import type { Result } from '../result.ts';
import type { Trajectory } from './trajectory.ts';
import type { Usage } from '../types.ts';
import type { Evidence } from './spans.ts';

export type SubjectResponse = {
  readonly output: string;
  readonly usage?: Usage;
  readonly trajectory?: Trajectory;
  readonly contexts?: readonly string[];
  // Set when waiting for evidence would otherwise count as the Subject's latency.
  readonly latencyMs?: number;
  // Files a coding agent created or changed, and whether it loaded the skill under test.
  readonly files?: Readonly<Record<string, string>>;
  readonly skillLoaded?: boolean;
};

export type SubjectFailure = { readonly detail: string };

// One conversation with an agent that keeps its own context between messages.
export type Conversation = {
  say(message: string): Promise<Result<SubjectResponse, SubjectFailure>>;
  // For agents whose steps and cost are only known afterwards, from traces: one entry per message sent.
  turnEvidence?(): Promise<Result<readonly Evidence[], SubjectFailure>>;
  end(): Promise<void>;
};

export type Subject = {
  readonly supportsTurns?: boolean;
  // Present when the agent can be talked to by a simulated user.
  converse?(metadata?: Readonly<Record<string, unknown>>): Promise<Result<Conversation, SubjectFailure>>;
  respond(input: string, earlierTurns?: readonly string[], metadata?: Readonly<Record<string, unknown>>): Promise<Result<SubjectResponse, SubjectFailure>>;
};
