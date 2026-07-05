import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

export const supportedEnvironments = ['dev', 'staging', 'production'];

export function resolveAppEnvironment(input = process.env.APP_ENV) {
  const normalized = `${input ?? 'dev'}`.trim().toLowerCase();

  if (supportedEnvironments.includes(normalized)) {
    return normalized;
  }

  throw new Error(
    `Unsupported APP_ENV "${input}". Expected one of: ${supportedEnvironments.join(', ')}.`,
  );
}

export function getEnvironmentFilePaths(rootDir, appEnv) {
  const envDir = path.join(rootDir, 'config', 'environments');

  return {
    base: path.join(envDir, `${appEnv}.env`),
    local: path.join(envDir, `${appEnv}.local.env`),
  };
}

export function loadEnvironmentConfig(rootDir, options = {}) {
  const appEnv = resolveAppEnvironment(options.appEnv);
  const explicitEnv = options.explicitEnv ?? process.env;
  const merged = {};
  const loadedFiles = [];
  const filePaths = getEnvironmentFilePaths(rootDir, appEnv);

  for (const filePath of [filePaths.base, filePaths.local]) {
    if (!existsSync(filePath)) {
      continue;
    }

    const parsed = parseEnv(readFileSync(filePath, 'utf8'));
    Object.assign(merged, parsed);
    loadedFiles.push(filePath);
  }

  Object.assign(merged, explicitEnv);
  merged.APP_ENV = appEnv;

  return {
    appEnv,
    env: merged,
    loadedFiles,
  };
}
