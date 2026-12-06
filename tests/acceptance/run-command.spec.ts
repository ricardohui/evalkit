import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, harness, temporaryDirectory } from '../support/cli.ts';
import { fakeClaude } from '../support/fake-claude.ts';

const promptSubject = ['--system-prompt', 'Name the capital only.', '--model', 'claude-haiku-5-5'];

describe('harness run', () => {
  it('REQ-011 REQ-012 REQ-020 REQ-040: scores a prompt subject on every case', () => {
    // Given a dataset and a model that gets one of two capitals right
    const dataset = datasetFile([
      { input: 'France?', expected: 'Paris' },
      { input: 'Spain?', expected: 'Madrid' },
    ]);
    const claude = fakeClaude({ kind: 'answers', byPrompt: { 'France?': 'Paris', 'Spain?': 'Seville' } });

    // When it is run
    const { status, stdout } = harness(['run', dataset, ...promptSubject], { claudeCommand: claude.command, cwd: temporaryDirectory() });

    // Then the report shows both outcomes
    expect(status).toBe(0);
    expect(stdout).toContain('capitals: 1/2 passed (50.0%), 1 failed, 0 errored');
    expect(stdout).toContain('exact_match: 0.50');
    expect(stdout).toContain('FAIL Spain?');
  });

  it('REQ-001: refuses a malformed dataset before calling the model', () => {
    const claude = fakeClaude({ kind: 'answers', byPrompt: {} });

    const { status, stderr } = harness(['run', datasetFile([{ expected: 'x' }]), ...promptSubject], { claudeCommand: claude.command, cwd: temporaryDirectory() });

    expect(status).toBe(2);
    expect(stderr).toContain('case 1');
    expect(claude.invocations()).toEqual([]);
  });

  it('REQ-011: treats a run without a subject as a usage error', () => {
    const { status, stderr } = harness(['run', datasetFile([{ input: 'q' }])]);

    expect(status).toBe(2);
    expect(stderr).toContain('--model');
  });
});

describe('harness run reports and subjects', () => {
  const subjectModule = (directory: string) => {
    const path = join(directory, 'agent.ts');
    writeFileSync(path, 'export const answer = (input: string): string => input.toUpperCase();\n');
    return `${path}#answer`;
  };

  it('REQ-011 REQ-026 REQ-130: runs a custom subject with chosen scorers and saves a reproducible report', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'abc', expected: 'ABC' }], directory);

    const { status } = harness(
      ['run', dataset, '--subject', subjectModule(directory), '--scorer', 'exact_match', '--scorer', 'length_max:5'],
      { cwd: directory },
    );

    expect(status).toBe(0);
    const [file] = readdirSync(join(directory, 'results'));
    const saved = JSON.parse(readFileSync(join(directory, 'results', file!), 'utf8'));
    expect(saved).toMatchObject({
      passRate: 1,
      run: {
        datasetChecksum: expect.stringMatching(/^[0-9a-f]{16}$/),
        subject: expect.stringContaining('agent.ts#answer'),
        passThreshold: 0.7,
        scorers: [{ name: 'exact_match' }, { name: 'length_range', config: { max: 5 } }],
      },
    });
  });

  it('REQ-030: reads settings from the config file and rejects unknown ones', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'a', expected: 'A' }], directory);
    writeFileSync(join(directory, 'evalkit.config.json'), '{"resultsDir":"out"}');
    const args = ['run', dataset, '--subject', subjectModule(directory)];

    expect(harness(args, { cwd: directory }).status).toBe(0);
    expect(readdirSync(join(directory, 'out'))).toHaveLength(1);

    writeFileSync(join(directory, 'evalkit.config.json'), '{"resultDir":"out"}');
    expect(harness(args, { cwd: directory })).toMatchObject({ status: 2, stderr: expect.stringContaining('resultDir') });
  });
});

describe('harness run gating', () => {
  const setUp = () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'a', expected: 'A' }, { input: 'b', expected: 'B' }], directory);
    const subject = (body: string) => {
      const path = join(directory, `agent-${Math.random().toString(36).slice(2)}.ts`);
      writeFileSync(path, `export default (input: string): string => ${body};\n`);
      return ['--subject', path];
    };
    const run = (body: string, ...flags: string[]) =>
      harness(['run', dataset, ...subject(body), '--golden', 'golden/base.json', ...flags], { cwd: directory });
    return { directory, run };
  };

  it('REQ-080 REQ-081 REQ-084 REQ-121: saves a baseline only on request and fails a regression', () => {
    const { run } = setUp();

    expect(run('input.toUpperCase()', '--save-golden').status).toBe(0);
    expect(run('input.toUpperCase()').status).toBe(0);
    const broken = run("input === 'a' ? 'A' : 'wrong'", '--min-pass-rate', '0');
    expect(broken.status).toBe(1);
    expect(broken.stdout).toContain('GATE FAILED: regression against the baseline');
    expect(run('input.toUpperCase()').status).toBe(0);
  });

  it('REQ-082: a missing baseline is an error, never a pass', () => {
    const { run } = setUp();

    expect(run('input')).toMatchObject({ status: 2, stderr: expect.stringContaining('golden/base.json') });
  });

  it('REQ-083 REQ-130: writes a markdown report and applies the length limit', () => {
    const { directory, run } = setUp();

    const { status } = run("'long answer'", '--save-golden', '--output', 'markdown', '--length-max', '3');

    expect(status).toBe(0);
    expect(readFileSync(join(directory, 'eval_report.md'), 'utf8')).toContain('| length_range |');
  });
});

describe('harness config file', () => {
  it('REQ-030: refuses a --config file that does not exist', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'a' }], directory);

    const result = harness(['run', dataset, '--model', 'm', '--config', 'typo.json'], { cwd: directory });

    expect(result).toMatchObject({ status: 2, stderr: expect.stringContaining('cannot read typo.json') });
  });
});

describe('harness judges', () => {
  const verdict = JSON.stringify({
    scores: Object.fromEntries(['Correctness', 'Completeness', 'Clarity', 'Conciseness'].map((name) => [name, { score: 4, reasoning: 'fine' }])),
  });

  it('REQ-050 REQ-053 REQ-054 REQ-016: judges outputs and reports judge cost apart from subject cost', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'a' }], directory);
    const claude = fakeClaude({ kind: 'prints', stdout: JSON.stringify({
      type: 'result', is_error: false, result: verdict, total_cost_usd: 0.002,
      usage: { input_tokens: 1, output_tokens: 1 },
    }) });

    const { status, stdout } = harness(
      ['run', dataset, '--model', 'claude-sonnet-5-5', '--scorer', 'judge'],
      { claudeCommand: claude.command, cwd: directory },
    );

    expect(status).toBe(0);
    expect(stdout).toContain('judge: 0.80');
    expect(stdout).toContain('cost: subject $0.0020, judge $0.0020');
    expect(stdout).toContain('warning: the judge model claude-sonnet-5-5 is also the subject model');
    expect(stdout).toContain('not applied by the model runner: temperature, maxOutputTokens');
  });

  it('REQ-057 REQ-058: records a calibration and warns when the judge model later differs', () => {
    const directory = temporaryDirectory();
    const calibration = join(directory, 'calibration.json');
    writeFileSync(calibration, JSON.stringify({
      judgeModel: 'old-judge',
      cases: [{ caseId: 'a', humanScore: 4, judgeScore: 4 }, { caseId: 'b', humanScore: 2, judgeScore: 2 }],
    }));

    const calibrated = harness(['calibrate', calibration], { cwd: directory });
    expect(calibrated.status).toBe(0);
    expect(calibrated.stdout).toContain('agreement 100.0%');

    const claude = fakeClaude({ kind: 'answers', byPrompt: {} });
    const run = harness(['run', datasetFile([{ input: 'a' }], directory), '--model', 'm', '--scorer', 'judge'], {
      claudeCommand: claude.command, cwd: directory,
    });
    expect(run.stdout).toContain('warning: judge model claude-sonnet-5-5 differs from old-judge used in the latest calibration');
  });
});

describe('harness agent evaluation', () => {
  const agent = (directory: string, response: string) => {
    const path = join(directory, 'agent.ts');
    writeFileSync(path, `export default () => (${response});\n`);
    return path;
  };

  it('REQ-070 REQ-072 REQ-077 REQ-150: scores the trajectory an agent returns, by category', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'status?', metadata: { expected_tools: ['lookup_order'], category: 'orders' } }], directory);
    const trajectory = `{ iterations: 2, steps: [{ type: 'tool_call', tool: 'lookup_order', arguments: {} }] }`;

    const { status, stdout } = harness(
      ['run', dataset, '--subject', agent(directory, `{ output: 'done', trajectory: ${trajectory} }`),
        '--scorer', 'tool_correctness', '--scorer', 'trajectory_efficiency'],
      { cwd: directory },
    );

    expect(status).toBe(0);
    expect(stdout).toContain('1/1 passed');
    expect(stdout).toContain('category orders: 1/1 passed');
  });

  it('REQ-150: errors a case whose trajectory is malformed', () => {
    const directory = temporaryDirectory();
    const dataset = datasetFile([{ input: 'q', metadata: { expected_tools: [] } }], directory);

    const { stdout } = harness(
      ['run', dataset, '--subject', agent(directory, `{ output: 'x', trajectory: { steps: 'none' } }`), '--scorer', 'tool_correctness'],
      { cwd: directory },
    );

    expect(stdout).toContain('1 errored');
  });
});
