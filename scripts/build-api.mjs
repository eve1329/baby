import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const apiDir = path.join(rootDir, 'apps', 'api');
const migrationsDir = path.join(apiDir, 'migrations');
const distDir = path.join(apiDir, 'dist');
const distMigrationsDir = path.join(distDir, 'migrations');

const build = spawnSync('tsc', ['-p', 'tsconfig.build.json'], {
  cwd: apiDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

if (build.status !== 0) {
  process.exit(build.status ?? 1);
}

if (build.error) {
  throw build.error;
}

if (existsSync(migrationsDir)) {
  rmSync(distMigrationsDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });
  cpSync(migrationsDir, distMigrationsDir, { recursive: true });
}
