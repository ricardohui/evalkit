// Cases for a suite from a registered dataset version: `...(await fromDataset('support@v3'))` in defineSuite.
import { datasetRegistry } from '../datasets/registry.ts';
import { caseIdOf } from '../runners/case-id.ts';
import type { EvalCase } from '../types.ts';
import type { SuiteCase } from './define.ts';

const DEFAULT_REGISTRY_DIR = 'datasets';

const origins: Readonly<Record<string, SuiteCase['origin']>> = { synthetic: 'synthetic', 'from-failure': 'promoted' };

// Tags of a suite case are text: the dataset's tags become 'true', and text metadata (a category, say) is kept.
function suiteCaseFrom(evalCase: EvalCase): SuiteCase {
  const metadataText = Object.entries(evalCase.metadata).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
  const origin = evalCase.tags.map((tag) => origins[tag]).find(Boolean);
  return {
    id: caseIdOf(evalCase),
    input: { userMessage: evalCase.input, ...(evalCase.earlierTurns ? { earlierTurns: evalCase.earlierTurns } : {}) },
    ...(evalCase.expected === undefined ? {} : { reference: evalCase.expected }),
    tags: { ...Object.fromEntries(evalCase.tags.map((tag) => [tag, 'true'])), ...Object.fromEntries(metadataText) },
    ...(origin ? { origin } : {}),
  };
}

export async function fromDataset(
  reference: string,
  { registryDir = DEFAULT_REGISTRY_DIR }: { registryDir?: string } = {},
): Promise<{ dataset: string; cases: SuiteCase[] }> {
  const [name = '', label] = reference.split('@');
  const loaded = await datasetRegistry(registryDir).load(name, label);
  if (!loaded.ok) throw new Error(loaded.error);
  return { dataset: `${name}@${loaded.value.version}`, cases: loaded.value.cases.map(suiteCaseFrom) };
}
