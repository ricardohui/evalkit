import { resolve } from 'node:path';
import type { AgentRunner, Harness } from '../agent-runners/agent-runner.ts';
import { withRepoFiles } from '../datasets/repo.ts';
import { failure, success, type Result } from '../result.ts';
import { agentCoreSubject, type AgentCoreSettings } from '../subjects/agentcore.ts';
import { codingAgentSubject } from '../subjects/coding-agent.ts';
import type { Files } from '../subjects/files.ts';
import { functionSubject } from '../subjects/module.ts';
import type { PromptVersion } from '../prompts/registry.ts';
import type { Subject } from '../subjects/subject.ts';

export type TargetContext = {
  // Folders a Target names are relative to the Suite file.
  readonly suiteFolder: string;
  readonly timeoutMs: number;
  readonly agentRunner: (options: { maxBudgetUsd?: number; harness: Harness }) => AgentRunner;
  // The latest version when no label is given.
  readonly prompts?: (name: string, label?: string) => Promise<Result<PromptVersion, string>>;
};

// `prompt` is the registered version the target used, as name@label.
export type PreparedTarget = { readonly subject: Subject; readonly startingFiles: Files; readonly prompt?: string };

export type Target = {
  readonly label: string;
  readonly model?: string;
  readonly skillDir?: string;
  prepare(context: TargetContext): Promise<Result<PreparedTarget, string>>;
};

const ready = (subject: Subject, startingFiles: Files = {}, prompt?: string) =>
  success({ subject, startingFiles, ...(prompt === undefined ? {} : { prompt }) });

async function registeredPrompt(reference: string, prompts: TargetContext['prompts']): Promise<Result<PromptVersion & { name: string }, string>> {
  if (!prompts) return failure('this run has no prompt registry');
  const [name = '', label] = reference.split('@');
  const loaded = await prompts(name, label);
  return loaded.ok ? success({ ...loaded.value, name }) : loaded;
}

function headlessAgent(options: {
  harness: Harness;
  model: string;
  skillDir?: string;
  repoDir?: string;
  instructions?: string;
  // A registered prompt, as name or name@label, used as the agent's instructions.
  prompt?: string;
  maxBudgetUsdPerRun?: number;
  shell?: 'sandboxed';
}): Target {
  const { harness, model, skillDir, repoDir, prompt, maxBudgetUsdPerRun, shell } = options;
  return {
    label: `headlessAgent ${harness}`,
    model,
    ...(skillDir === undefined ? {} : { skillDir }),
    async prepare({ suiteFolder, agentRunner, prompts }) {
      if (prompt !== undefined && options.instructions !== undefined) return failure('give either prompt or instructions, not both');
      let instructions = options.instructions;
      let used: string | undefined;
      if (prompt !== undefined) {
        const registered = await registeredPrompt(prompt, prompts);
        if (!registered.ok) return registered;
        instructions = registered.value.text;
        used = `${registered.value.name}@${registered.value.label}`;
      }
      if (harness !== 'claude' && harness !== 'bedrock') return failure(`harness "${String(harness)}" is not built; use "claude" or "bedrock"`);
      let files: Files = {};
      if (repoDir !== undefined) {
        const seeded = await withRepoFiles({ input: '-', metadata: { repo: repoDir }, tags: [] }, suiteFolder);
        if (!seeded.ok) return seeded;
        files = seeded.value.metadata['files'] as Files;
      }
      const runner = agentRunner({ harness, ...(maxBudgetUsdPerRun === undefined ? {} : { maxBudgetUsd: maxBudgetUsdPerRun }) });
      const skill = skillDir === undefined ? undefined : resolve(suiteFolder, skillDir);
      return ready(codingAgentSubject(runner, { model, ...(skill === undefined ? {} : { skill }), ...(instructions === undefined ? {} : { instructions }), ...(shell ? { shell } : {}) }), files, used);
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
