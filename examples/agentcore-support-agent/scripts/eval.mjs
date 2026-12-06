// Evaluates the deployed agent. Extra arguments go to `evalkit run`, for example --save-golden.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const outputs = JSON.parse(readFileSync('cdk-outputs.json', 'utf8')).EvalkitSupportAgentStack;
mkdirSync('results', { recursive: true });
writeFileSync('results/agent.json', JSON.stringify({ arn: outputs.RuntimeArn, traces: {} }));

const scorers = [
  '!tool_correctness', 'tool_order', 'trajectory_efficiency', 'contains',
  'context_recall', 'faithfulness', 'declines', 'task_completion', 'judge',
];
console.log(`evaluating the ${outputs.Variant} variant`);
const run = spawnSync(
  'node',
  [
    '../../dist/cli/main.js', 'run', 'eval/dataset.json',
    '--agentcore', 'results/agent.json',
    ...scorers.flatMap((scorer) => ['--scorer', scorer]),
    '--golden', 'results/golden/baseline.json',
    '--experiment', `${outputs.Variant} variant`,
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);
process.exit(run.status ?? 1);
