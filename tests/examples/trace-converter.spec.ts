import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';

const converter = resolve('examples/custom-reviewer/convert-trace.ts');

// What some other tool might export; the converter is the only code that knows this shape.
const exported = {
  sessionId: 's-42',
  model: 'gpt-x',
  tool: 'vscode',
  events: [
    { type: 'user', text: 'Add tests for the cart' },
    { type: 'tool', name: 'read_file', args: { path: 'src/cart.ts' }, output: 'export const cart = 1;' },
    { type: 'tool', name: 'run_tests', args: {}, output: 'command not found', failed: true },
    { type: 'assistant', text: 'I could not run the tests.' },
  ],
};

describe('REQ-214: converting another tool\'s trace into a review queue', () => {
  const converted = () => {
    const folder = temporaryDirectory();
    const input = join(folder, 'trace.json');
    const queue = join(folder, 'queue.jsonl');
    writeFileSync(input, JSON.stringify(exported));
    const run = spawnSync(process.execPath, [converter, input, queue], { encoding: 'utf8' });
    return { run, queue, items: () => readFileSync(queue, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
  };

  it('writes one item whose steps keep the order, the tool results and their errors', () => {
    const { items } = converted();

    expect(items()).toHaveLength(1);
    expect(items()[0].record.steps).toMatchObject([
      { kind: 'message', role: 'user', content: 'Add tests for the cart' },
      { kind: 'tool_call', name: 'read_file', input: { path: 'src/cart.ts' }, id: 't1' },
      { kind: 'tool_result', name: 'read_file', isError: false, id: 't1' },
      { kind: 'tool_call', name: 'run_tests', id: 't2' },
      { kind: 'tool_result', name: 'run_tests', isError: true, output: 'command not found', id: 't2' },
      { kind: 'message', role: 'assistant', content: 'I could not run the tests.' },
    ]);
    expect(items()[0]).toMatchObject({ record: { output: 'I could not run the tests.', meta: { harness: 'vscode', model: 'gpt-x' } }, blind: true });
  });

  it('writes a queue that the harness accepts', () => {
    const { queue } = converted();

    expect(harness(['review', 'check', queue]).stdout).toContain('1 items and 0 labels follow the protocol');
  });
});
