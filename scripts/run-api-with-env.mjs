import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvironmentConfig } from './env-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const { env } = loadEnvironmentConfig(rootDir);
const [, , scriptName = 'dev', ...forwardedArgs] = process.argv;

const result = spawnSync(
  'npm',
  [
    'run',
    scriptName,
    '--workspace',
    '@baby/api',
    ...(forwardedArgs.length > 0 ? ['--', ...forwardedArgs] : []),
  ],
  {
    cwd: rootDir,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  },
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (result.error) {
  throw result.error;
}
