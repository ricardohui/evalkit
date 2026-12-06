import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { runNodeTests } from '../../src/sandbox/node-tests.ts';

const attempting = (statement: string) => ({
  'a.spec.ts': `import { test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
test('should not be allowed', async () => { ${statement}; });
`,
});

describe('running tests an agent wrote', () => {
  it.each([
    ['reading outside the folder', `readFileSync('/etc/hosts')`],
    ['writing a file', `writeFileSync('x', 'y')`],
    ['starting a process', `execSync('id')`],
  ])('blocks %s', async (_, statement) => {
    const ran = await runNodeTests(attempting(statement), 'a.spec.ts');

    expect(ran).toMatchObject({ ok: true, value: { passed: 0, output: expect.stringContaining('ERR_ACCESS_DENIED') } });
  });

  it('blocks using the network', async () => {
    let requests = 0;
    const server = createServer((_, response) => void response.end(String(++requests)));
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    const { port } = server.address() as AddressInfo;

    const ran = await runNodeTests(attempting(`await fetch('http://127.0.0.1:${port}')`), 'a.spec.ts');
    server.close();

    expect(ran).toMatchObject({ ok: true, value: { passed: 0 } });
    expect(requests).toBe(0);
  });

  it('passes no environment variables on', async () => {
    process.env['EVALKIT_CANARY'] = 'dummy';

    const ran = await runNodeTests(attempting(`if (process.env.EVALKIT_CANARY) throw new Error('leaked')`), 'a.spec.ts');

    expect(ran).toMatchObject({ ok: true, value: { passed: 1, exitCode: 0 } });
  });
});
