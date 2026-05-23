import { mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const mobileDir = path.join(rootDir, 'apps', 'mobile');
const entryFile = path.join(mobileDir, 'index.js');
const outDir = path.join(mobileDir, 'build');
const bundleOutput = path.join(outDir, 'index.bundle');
const assetsDest = outDir;

mkdirSync(outDir, { recursive: true });

const result = spawnSync(
  process.execPath,
  [
    path.join(rootDir, 'node_modules', 'react-native', 'cli.js'),
    'bundle',
    '--platform',
    'ios',
    '--dev',
    'false',
    '--entry-file',
    entryFile,
    '--bundle-output',
    bundleOutput,
    '--assets-dest',
    assetsDest,
    '--config',
    path.join(mobileDir, 'metro.config.js'),
  ],
  {
    cwd: mobileDir,
    stdio: 'inherit',
  },
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
