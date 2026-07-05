#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const iosProjectDir =
  process.env.PROJECT_DIR ??
  path.join(rootDir, 'apps', 'mobile', 'ios');
const nodeBinary = process.env.NODE_BINARY || process.execPath;
const reactNativePath = process.env.REACT_NATIVE_PATH;

if (!reactNativePath) {
  throw new Error('Missing REACT_NATIVE_PATH in the Xcode build environment.');
}

runCommand(nodeBinary, [path.join(rootDir, 'scripts', 'generate-mobile-runtime-config.mjs')]);
runCommand(path.join(reactNativePath, 'scripts', 'react-native-xcode.sh'), []);

function runCommand(command, args) {
  const result = spawnSync(command, args, {
    cwd: iosProjectDir,
    env: process.env,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
