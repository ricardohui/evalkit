// A coding agent working in a folder. opencode or Copilot would be further implementations.
import type { Result } from '../result.ts';
import type { Trajectory } from '../subjects/trajectory.ts';
import type { Usage } from '../types.ts';

// Which agent does the work: Claude Code on this computer, or a Bedrock model with file tools.
export type Harness = 'claude' | 'bedrock';

export type AgentRequest = {
  readonly prompt: string;
  readonly folder: string;
  readonly model: string;
  readonly skill?: string;
  // Restricted mode ignores the folder's CLAUDE.md, so the agent's role is given here.
  readonly instructions?: string;
  // Absent: file tools only.
  readonly shell?: 'sandboxed';
  // Several requests that share a session, so the agent remembers the earlier ones.
  readonly session?: { readonly id: string; readonly continuing: boolean };
};

export type AgentReply = {
  readonly output: string;
  readonly trajectory: Trajectory;
  readonly usage: Usage;
  // Absent when no skill was installed, or when the agent does not reveal it.
  readonly skillLoaded?: boolean;
};

export type AgentFailure = { readonly detail: string };

export type AgentRunner = {
  readonly id: string;
  run(request: AgentRequest): Promise<Result<AgentReply, AgentFailure>>;
};
