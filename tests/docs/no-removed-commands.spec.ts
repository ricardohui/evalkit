import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const markdownUnder = (folder: string): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === 'results') return [];
    const path = join(folder, entry.name);
    return entry.isDirectory() ? markdownUnder(path) : path.endsWith('.md') ? [path] : [];
  });

const documents = ['README.md', 'AGENTS.md', ...markdownUnder('docs/guides'), ...markdownUnder('examples')];

// Dataset mode was removed; the registry commands (register, history, add-failure, compare) remain.
const REMOVED = [
  /--scorer\b/, /--subject\b/, /--golden\b/, /--agentcore\b/, /--save-golden\b/, /--repeat\b/, /--tiered\b/, /--system-prompt\b/,
  /evalkit (calibrate|annotate|migrate)\b/, /dataset generate/, /eval:dataset|eval:baseline/,
  /evalkit run (dataset|cases)\.json/, /evalkit run registry:/, /releaseJudgeModels|judgeProvider|goldenDir|passThreshold|regressionTolerance/,
];

describe('the documentation', () => {
  it.each(documents)('%s describes no command or setting of the removed dataset mode', (path) => {
    const text = readFileSync(path, 'utf8');
    const found = REMOVED.filter((pattern) => pattern.test(text)).map(String);

    expect(found).toEqual([]);
  });
});
