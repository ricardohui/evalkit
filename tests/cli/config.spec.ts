import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/cli/config.ts';
import { temporaryDirectory } from '../support/cli.ts';

const configWith = async (settings: object) => {
  const path = join(temporaryDirectory(), 'evalkit.config.json');
  writeFileSync(path, JSON.stringify(settings));
  return loadConfig(path);
};

describe('the config file', () => {
  it('accepts the settings that runs read', async () => {
    const loaded = await configWith({ resultsDir: 'out', budgetUsd: 1, cacheDir: '.c', suiteExperimentsFile: 'runs.json' });

    expect(loaded).toMatchObject({ ok: true, value: { resultsDir: 'out', budgetUsd: 1 } });
  });

  it.each(['examples/skill-eval/evalkit.config.json', 'examples/agentcore-support-agent/evalkit.config.json'])('loads the config of %s', async (path) => {
    expect((await loadConfig(path)).ok).toBe(true);
  });

  it.each([
    'goldenDir', 'passThreshold', 'regressionTolerance', 'judgeModel', 'judgeProvider',
    'requestBudgetUsd', 'releaseJudgeModels', 'experimentsFile', 'scenarios', 'dimensions',
  ])('refuses %s, a setting of the removed dataset mode, and names it', async (key) => {
    const loaded = await configWith({ [key]: 'x' });

    expect(loaded.ok).toBe(false);
    if (!loaded.ok) {
      expect(loaded.error).toMatch(/unrecognized key/i);
      expect(loaded.error).toContain(key);
    }
  });
});
