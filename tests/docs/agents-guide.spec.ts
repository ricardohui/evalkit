import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const slug = (heading: string) =>
  heading.toLowerCase().replace(/[^a-z0-9 -]/g, '').trim().replace(/ /g, '-');

const readme = readFileSync('README.md', 'utf8');
const headings = new Set([...readme.matchAll(/^#{2,3} (.+)$/gm)].map((match) => slug(match[1]!)));
const agents = readFileSync('AGENTS.md', 'utf8');

describe('REQ-215: AGENTS.md points coding agents to the README', () => {
  it('links only to README sections that exist', () => {
    const anchors = [...agents.matchAll(/\]\(README\.md#([^)]+)\)/g)].map((match) => match[1]!);

    expect(anchors.length).toBeGreaterThan(3);
    for (const anchor of anchors) expect(headings, anchor).toContain(anchor);
  });

  it('covers how to use evalkit and how to build a custom review interface', () => {
    expect(agents).toContain('README.md#build-your-own-review-interface');
    expect(agents).toContain('README.md#trace-and-review-schemas');
    expect(agents).toContain('README.md#quick-start-run-gate-and-review-an-agent-offline');
  });

  it('keeps people in charge of their own labels', () => {
    expect(agents).toMatch(/never (write|supply|invent) (a )?label/i);
  });
});
