import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { datasetFile, temporaryDirectory } from '../support/cli.ts';

describe('the evalkit command', () => {
  it('REQ-130: builds and runs by name from any folder', { timeout: 60_000 }, () => {
    execFileSync('pnpm', ['build']);
    const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
    const directory = temporaryDirectory();
    const command = join(directory, 'evalkit');
    symlinkSync(resolve(manifest.bin.evalkit), command);

    const { status, stdout } = spawnSync(command, ['validate', datasetFile([{ input: 'q' }], directory)], {
      encoding: 'utf8',
      cwd: directory,
    });

    expect(status).toBe(0);
    expect(stdout).toContain('capitals: 1 cases');
    expect(spawnSync(command, [], { encoding: 'utf8' }).stderr).toContain('usage: evalkit run');
  });
});
