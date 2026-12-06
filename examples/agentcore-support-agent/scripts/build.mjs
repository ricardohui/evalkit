// The deployment folder needs its own node_modules: ADOT patches require() at runtime,
// so dependencies must not be bundled into one file.
import { execFileSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const run = (command, args, cwd) => execFileSync(command, args, { cwd, stdio: 'inherit' });

rmSync('build', { recursive: true, force: true });
run('npx', ['tsc', '-p', 'tsconfig.build.json']);
const { name, type, engines, dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
writeFileSync('build/package.json', JSON.stringify({ name, type, engines, dependencies, private: true }, null, 2));
copyFileSync('package-lock.json', 'build/package-lock.json');
run('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], 'build');
