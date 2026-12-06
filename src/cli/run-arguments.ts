import { parseArgs } from 'node:util';
import { failure, success, type Result } from '../result.ts';
import { PROVIDERS, type Provider } from './config.ts';

const DEFAULT_SCORERS = ['exact_match', 'contains'];
const AGENT_SCORERS = ['skill_trigger', 'files_exist', 'file_contains'];
const AGENTS = ['claude'] as const;
const DEFAULT_AGENT_MODEL = 'claude-haiku-5-5';
const DEFAULT_AGENT_REPEATS = '3';
export const PRESETS = ['pre-merge', 'nightly', 'release'] as const;
export type Preset = (typeof PRESETS)[number];

export const USAGE =
  'usage: evalkit run <dataset> (--model <id> [--provider claude|bedrock] [--system-prompt <text>] | --subject <path#export> | --agentcore <arn|settings.json> | --agent claude (--skill <folder> | --no-skill) [--model <id>]) [--scorer <name[:argument]>]... [--golden <file> [--save-golden]] [--min-pass-rate <0..1>] [--output text|markdown] [--length-max <n>] [--tiered] [--no-cache] [--preset pre-merge|nightly|release] [--repeat <n>] [--experiment <description> [--notes <text>]] [--config <file>]';

export type SubjectChoice =
  | { readonly kind: 'prompt'; readonly provider: Provider; readonly model: string; readonly systemPrompt?: string }
  | { readonly kind: 'module'; readonly specification: string }
  | { readonly kind: 'agentcore'; readonly specification: string }
  | { readonly kind: 'agent'; readonly agent: (typeof AGENTS)[number]; readonly model: string; readonly skill?: string };

export type RunArguments = {
  datasetPath: string;
  subjectChoice: SubjectChoice;
  scorerSpecifications: string[];
  configPath: string | undefined;
  gating: { golden: string | undefined; saveGolden: boolean; minimumPassRate: number | undefined };
  markdown: boolean;
  tiered: boolean;
  noCache: boolean;
  preset: Preset | undefined;
  repeat: number;
  experiment: { description: string; notes?: string } | undefined;
};

export function parseRunArguments(args: string[]): Result<RunArguments, string> {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: {
        model: { type: 'string' },
        'system-prompt': { type: 'string' },
        subject: { type: 'string' },
        agentcore: { type: 'string' },
        agent: { type: 'string' },
        skill: { type: 'string' },
        'no-skill': { type: 'boolean' },
        provider: { type: 'string' },
        scorer: { type: 'string', multiple: true },
        config: { type: 'string' },
        golden: { type: 'string' },
        'save-golden': { type: 'boolean' },
        'min-pass-rate': { type: 'string' },
        output: { type: 'string' },
        'length-max': { type: 'string' },
        tiered: { type: 'boolean' },
        'no-cache': { type: 'boolean' },
        preset: { type: 'string' },
        repeat: { type: 'string' },
        experiment: { type: 'string' },
        notes: { type: 'string' },
      },
    });
    const [datasetPath] = positionals;
    if (datasetPath === undefined) return failure(`a dataset file is required\n${USAGE}`);
    const { model, subject, agentcore, 'system-prompt': systemPrompt } = values;
    const { agent, skill, 'no-skill': noSkill = false } = values;
    // With --agent, --model names the agent's model.
    if ([agent ?? model, subject, agentcore].filter((choice) => choice !== undefined).length !== 1) {
      return failure(`choose one subject: --model, --subject, --agentcore or --agent\n${USAGE}`);
    }
    const provider = PROVIDERS.find((each) => each === (values.provider ?? 'claude'));
    if (!provider) return failure(`--provider must be one of ${PROVIDERS.join(', ')}\n${USAGE}`);
    const agentName = AGENTS.find((each) => each === agent);
    if (agent !== undefined && !agentName) return failure(`--agent must be one of ${AGENTS.join(', ')}\n${USAGE}`);
    if (agent !== undefined && (skill !== undefined) === noSkill) {
      return failure(`choose --skill <folder> or --no-skill\n${USAGE}`);
    }
    if (agent === undefined && (skill !== undefined || noSkill)) return failure(`--skill needs --agent\n${USAGE}`);
    const subjectChoice: SubjectChoice =
      agentName !== undefined
        ? { kind: 'agent', agent: agentName, model: model ?? DEFAULT_AGENT_MODEL, ...(skill === undefined ? {} : { skill }) }
        : agentcore !== undefined
        ? { kind: 'agentcore', specification: agentcore }
        : subject !== undefined
        ? { kind: 'module', specification: subject }
        : { kind: 'prompt', provider, model: model!, ...(systemPrompt === undefined ? {} : { systemPrompt }) };
    const { golden, output = 'text', 'length-max': lengthMax } = values;
    const saveGolden = values['save-golden'] ?? false;
    if (saveGolden && golden === undefined) return failure(`--save-golden needs --golden\n${USAGE}`);
    if (output !== 'text' && output !== 'markdown') return failure(`--output must be text or markdown\n${USAGE}`);
    const preset = PRESETS.find((each) => each === values.preset);
    if (values.preset !== undefined && !preset) return failure(`--preset must be one of ${PRESETS.join(', ')}\n${USAGE}`);
    const repeat = Number(values.repeat ?? (agent === undefined || values.golden !== undefined ? '1' : DEFAULT_AGENT_REPEATS));
    if (!Number.isInteger(repeat) || repeat < 1) return failure(`--repeat must be a whole number from 1\n${USAGE}`);
    if (repeat > 1 && golden !== undefined) return failure(`--repeat cannot be combined with --golden\n${USAGE}`);
    const rateText = values['min-pass-rate'];
    const minimumPassRate = rateText === undefined ? undefined : Number(rateText);
    if (minimumPassRate !== undefined && !(rateText!.trim() !== '' && minimumPassRate >= 0 && minimumPassRate <= 1)) {
      return failure(`--min-pass-rate must be between 0 and 1\n${USAGE}`);
    }
    return success({
      datasetPath,
      subjectChoice,
      scorerSpecifications: [
        ...(values.scorer ?? (agent === undefined ? DEFAULT_SCORERS : AGENT_SCORERS)),
        ...(lengthMax === undefined ? [] : [`length_max:${lengthMax}`]),
      ],
      configPath: values.config,
      gating: { golden, saveGolden, minimumPassRate },
      markdown: output === 'markdown',
      tiered: values.tiered ?? false,
      noCache: values['no-cache'] ?? false,
      preset,
      repeat,
      experiment: values.experiment === undefined
        ? undefined
        : { description: values.experiment, ...(values.notes === undefined ? {} : { notes: values.notes }) },
    });
  } catch (error) {
    return failure(`${(error as Error).message}\n${USAGE}`);
  }
}
