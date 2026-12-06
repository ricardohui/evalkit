import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  claudeHeadless, compareWithBaseline, contains, evaluate, gate, loadDataset, textReport, toolCorrectness,
  trajectoryEfficiency, type ModelRunner, type RecordedReport, type Report,
} from '../../src/index.ts';
import { supportAgent } from './agent.ts';
import { IMPROVED_PROMPT, INITIAL_PROMPT } from './prompts.ts';
import { scriptedModel } from './scripted-model.ts';

// node examples/support-agent/evaluate.ts                     offline and deterministic
// node examples/support-agent/evaluate.ts --model <claude id>  real, billable calls
const modelFlag = process.argv.indexOf('--model');
const model = modelFlag === -1 ? 'scripted' : process.argv[modelFlag + 1]!;
const runner: ModelRunner = modelFlag === -1 ? scriptedModel : claudeHeadless({ command: 'claude', timeoutMs: 120_000 });

const loaded = await loadDataset(join(dirname(fileURLToPath(import.meta.url)), 'dataset.json'));
if (!loaded.ok) throw new Error(loaded.error);

const measure = async (systemPrompt: string): Promise<RecordedReport> => ({
  ...(await evaluate({
    dataset: loaded.value,
    subject: supportAgent(runner, { model, systemPrompt }),
    scorers: [{ ...contains(), required: true }, toolCorrectness(), trajectoryEfficiency()],
    passThreshold: 0.7,
  })),
  run: { startedAt: new Date().toISOString(), datasetChecksum: 'example', subject: systemPrompt, passThreshold: 0.7, scorers: [] },
});

const causes = (report: Report) => {
  const counts = new Map<string, number>();
  for (const result of report.results.filter((each) => each.outcome !== 'passed')) {
    const failing = result.outcome === 'errored'
      ? ['error']
      : result.scores.flatMap((score) => (score.kind === 'scored' && !score.passed ? [score.scorer] : []));
    const cause = `${String(result.evalCase.metadata['category'])}: ${failing.join(' + ') || 'low average'}`;
    counts.set(cause, (counts.get(cause) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([cause, count]) => `  ${count} x ${cause}`);
};

console.log('=== 1. Baseline: initial prompt ===');
const baseline = await measure(INITIAL_PROMPT);
console.log(textReport(baseline).split('\nFAIL')[0]);
console.log('\n=== 2. Failures by cause ===');
console.log(causes(baseline).join('\n'));

console.log('\n=== 3. Improved prompt ===');
const improved = await measure(IMPROVED_PROMPT);
console.log(textReport(improved).split('\nFAIL')[0]);
console.log(`pass rate ${(baseline.passRate * 100).toFixed(1)}% to ${(improved.passRate * 100).toFixed(1)}%`);

console.log('\n=== 4. Gate ===');
const comparison = compareWithBaseline(improved, baseline, 0.05);
if (!comparison.ok) throw new Error(comparison.error);
const problems = gate(improved, { minimumPassRate: 0.8, comparison: comparison.value });
console.log(problems.length ? problems.map((each) => `GATE FAILED: ${each}`).join('\n') : 'gate passed');
process.exitCode = problems.length ? 1 : 0;
