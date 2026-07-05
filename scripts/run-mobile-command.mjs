import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvironmentConfig } from './env-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const mobileDir = path.join(rootDir, 'apps', 'mobile');
const [, , commandName, ...restArgs] = process.argv;

if (!commandName) {
  throw new Error('Expected a mobile command, for example: start, ios, android, test.');
}

const { env } = loadEnvironmentConfig(rootDir);

runNodeScript('scripts/generate-mobile-runtime-config.mjs');

const args = ['run', commandName, '--workspace', '@baby/mobile'];

if (restArgs.length > 0) {
  args.push('--', ...restArgs);
}

const result = spawnSync('npm', args, {
  cwd: rootDir,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.error) {
  throw result.error;
}

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

function runNodeScript(relativePath) {
  const result = spawnSync(process.execPath, [path.join(rootDir, relativePath)], {
    cwd: mobileDir,
    env,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
