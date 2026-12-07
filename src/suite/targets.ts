import { resolve } from 'node:path';
import type { AgentRunner, Harness } from '../agent-runners/agent-runner.ts';
import { withRepoFiles } from '../datasets/repo.ts';
import { failure, success, type Result } from '../result.ts';
import { agentCoreSubject, type AgentCoreSettings } from '../subjects/agentcore.ts';
import { codingAgentSubject } from '../subjects/coding-agent.ts';
import type { Files } from '../subjects/files.ts';
import { functionSubject } from '../subjects/module.ts';
import type { Subject } from '../subjects/subject.ts';

export type TargetContext = {
  // Folders a Target names are relative to the Suite file.
  readonly suiteFolder: string;
  readonly timeoutMs: number;
  readonly agentRunner: (options: { maxBudgetUsd?: number; harness: Harness }) => AgentRunner;
};

export type PreparedTarget = { readonly subject: Subject; readonly startingFiles: Files };

export type Target = {
  readonly label: string;
  readonly model?: string;
  readonly skillDir?: string;
  prepare(context: TargetContext): Promise<Result<PreparedTarget, string>>;
};

const ready = (subject: Subject, startingFiles: Files = {}) => success({ subject, startingFiles });

function headlessAgent(options: {
  harness: Harness;
  model: string;
  skillDir?: string;
  repoDir?: string;
  instructions?: string;
  maxBudgetUsdPerRun?: number;
  shell?: 'sandboxed';
}): Target {
  const { harness, model, skillDir, repoDir, instructions, maxBudgetUsdPerRun, shell } = options;
  return {
    label: `headlessAgent ${harness}`,
    model,
    ...(skillDir === undefined ? {} : { skillDir }),
    async prepare({ suiteFolder, agentRunner }) {
      if (harness !== 'claude' && harness !== 'bedrock') return failure(`harness "${String(harness)}" is not built; use "claude" or "bedrock"`);
      let files: Files = {};
      if (repoDir !== undefined) {
        const seeded = await withRepoFiles({ input: '-', metadata: { repo: repoDir }, tags: [] }, suiteFolder);
        if (!seeded.ok) return seeded;
        files = seeded.value.metadata['files'] as Files;
      }
      const runner = agentRunner({ harness, ...(maxBudgetUsdPerRun === undefined ? {} : { maxBudgetUsd: maxBudgetUsdPerRun }) });
      const skill = skillDir === undefined ? undefined : resolve(suiteFolder, skillDir);
      return ready(codingAgentSubject(runner, { model, ...(skill === undefined ? {} : { skill }), ...(instructions === undefined ? {} : { instructions }), ...(shell ? { shell } : {}) }), files);
    },
  };
}

function inProcess(answer: (input: string) => unknown, options: { model?: string } = {}): Target {
  return { label: 'inProcess', ...options, prepare: async () => ready(functionSubject(answer)) };
}

const RUNTIME_ARN = /^arn:aws[\w-]*:bedrock-agentcore:[a-z0-9-]+:\d{12}:runtime\/.+$/;

function subject(built: Subject, options: { model?: string } = {}): Target {
  return { label: 'subject', ...options, prepare: async () => ready(built) };
}

function agentCore(settings: AgentCoreSettings & { model?: string }): Target {
  const { model, ...runtime } = settings;
  return {
    label: 'agentCore',
    ...(model === undefined ? {} : { model }),
    prepare: async ({ timeoutMs }) =>
      RUNTIME_ARN.test(runtime.arn)
        ? ready(agentCoreSubject(runtime, { timeoutMs }))
        : failure(`"${runtime.arn}" is not an AgentCore runtime ARN`),
  };
}

export const targets = { headlessAgent, inProcess, subject, agentCore };
