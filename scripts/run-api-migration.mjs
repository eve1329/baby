import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiDir = path.join(rootDir, 'apps', 'api');
const builtEntrypoint = path.join(apiDir, 'dist', 'database', 'cli.js');
const sourceEntrypoint = path.join(apiDir, 'src', 'database', 'cli.ts');
const command = process.argv[2] ?? 'migrate';
const canUseSourceEntrypoint = existsSync(sourceEntrypoint);

const runner = canUseSourceEntrypoint
  ? {
      command: 'node',
      args: ['--import', 'tsx', sourceEntrypoint, command],
    }
  : existsSync(builtEntrypoint)
  ? {
      command: 'node',
      args: [builtEntrypoint, command],
    }
  : {
      command: 'node',
      args: ['--import', 'tsx', sourceEntrypoint, command],
    };

const result = spawnSync(runner.command, runner.args, {
  cwd: rootDir,
  env: process.env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

if (result.error) {
  throw result.error;
}
