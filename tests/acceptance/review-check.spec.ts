import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { harness, temporaryDirectory } from '../support/cli.ts';
import { aLabel } from '../support/labels.ts';
import { aForeignItem } from '../support/review-items.ts';

function checking(items: object[], labels?: object[]) {
  const cwd = temporaryDirectory();
  const write = (name: string, lines: object[]) =>
    writeFileSync(join(cwd, name), lines.map((each) => JSON.stringify(each)).join('\n'));
  write('queue.jsonl', items);
  if (labels) write('labels.jsonl', labels);
  return harness(['review', 'check', 'queue.jsonl', ...(labels ? ['labels.jsonl'] : [])], { cwd });
}

const label = (overrides = {}) =>
  aLabel({ itemId: 'q1-1', recordId: 'r1/deploy/1', task: 'open_coding', failureMode: undefined, ...overrides });

describe('checking review files', () => {
  it('REQ-205/207: accepts a queue and labels made by another tool', () => {
    const fromMessages = aForeignItem({ itemId: 'q1-2', case: { id: 'deploy', input: [{ role: 'user', content: 'hi' }], reference: { region: 'x' } } });

    const { stdout, status } = checking([aForeignItem(), fromMessages], [label()]);

    expect(stdout).toContain('2 items and 1 labels follow the protocol');
    expect(status).toBe(0);
  });

  it('REQ-207: names the file and line of every problem', () => {
    const { stdout, status } = checking(
      [aForeignItem(), aForeignItem(), { schema: 'nope' }, aForeignItem({ itemId: 'q1-3', task: 'apply_modes' })],
      [label({ aiAssisted: true, supersedes: undefined }), { verdict: 'maybe' }],
    );

    expect(status).toBe(1);
    expect(stdout).toContain('queue.jsonl line 2: item id q1-1 is used twice');
    expect(stdout).toContain('queue.jsonl line 3:');
    expect(stdout).toContain('queue.jsonl line 4: apply_modes queues cannot be labelled');
    expect(stdout).toContain('labels.jsonl line 2:');
  });

  it('REQ-207: applies the label rules', () => {
    const blind = aForeignItem({ blind: true });

    const { stdout, status } = checking([blind], [label({ aiAssisted: true })]);

    expect(status).toBe(1);
    expect(stdout).toContain('labels.jsonl line 1: AI-assisted');
  });
});
