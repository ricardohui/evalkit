// Runs code an agent wrote. Node's permission model allows reading the temporary folder and
// nothing else: no writes, child processes or network, and no environment variables are passed.
// This limits accidents; it is not a security boundary against hostile code.
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { failure, success } from '../result.ts';
import type { TestOutcome, TestRunner } from '../scorers/workspace.ts';
import { inTemporaryFolder, writeFiles } from '../subjects/workspace.ts';

const TEST_TIMEOUT_MS = 20_000;

export const runNodeTests: TestRunner = async (files, path) => {
  if (!process.allowedNodeEnvironmentFlags.has('--allow-net')) {
    return failure('running tests needs Node 25 or later, which can block network access');
  }
  return inTemporaryFolder(async (folder) => {
    await writeFiles(folder, files);
    return success(await run(await realpath(folder), path));
  });
};

function run(folder: string, path: string): Promise<TestOutcome> {
  return new Promise((done) => {
    const child = spawn(
      process.execPath,
      ['--permission', `--allow-fs-read=${folder}`, '--test-reporter=tap', path],
      { cwd: folder, env: {}, timeout: TEST_TIMEOUT_MS, killSignal: 'SIGKILL' },
    );
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    child.on('error', (error) => done({ passed: 0, exitCode: null, output: error.message }));
    child.on('close', (exitCode) => done({ passed: Number(/^# pass (\d+)/m.exec(output)?.[1] ?? 0), exitCode, output }));
  });
}
