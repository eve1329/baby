import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadEnvironmentConfig } from './env-utils.mjs';

const deploymentEnvironments = new Set(['staging', 'production']);
const requiredKeys = [
  'DATABASE_URL',
  'AUTH_TOKEN_SECRET',
  'AMAP_WEB_SERVICE_KEY',
  'MOBILE_API_BASE_URL_IOS',
  'MOBILE_API_BASE_URL_ANDROID',
  'MOBILE_WS_BASE_URL_IOS',
  'MOBILE_WS_BASE_URL_ANDROID',
];
const placeholderValues = new Set([
  'replace-me-staging-secret',
  'replace-me-production-secret',
  'replace-me-staging-amap-key',
  'replace-me-production-amap-key',
]);
const localDatabaseHosts = new Set([
  '127.0.0.1',
  'localhost',
  '0.0.0.0',
  '::1',
  '[::1]',
]);
const apiUrlKeys = [
  'MOBILE_API_BASE_URL_IOS',
  'MOBILE_API_BASE_URL_ANDROID',
];
const websocketUrlKeys = [
  'MOBILE_WS_BASE_URL_IOS',
  'MOBILE_WS_BASE_URL_ANDROID',
];

export function validateProductionReadiness({ appEnv, env, loadedFiles = [] }) {
  const errors = [];

  if (!deploymentEnvironments.has(appEnv)) {
    errors.push({
      key: 'APP_ENV',
      message: 'APP_ENV must be staging or production for deployment readiness checks.',
    });
    return { appEnv, loadedFiles, errors };
  }

  for (const key of requiredKeys) {
    const value = readValue(env, key);

    if (!value) {
      errors.push({
        key,
        message: `${key} is required for APP_ENV=${appEnv}.`,
      });
    }
  }

  for (const key of requiredKeys) {
    const value = readValue(env, key);

    if (value && placeholderValues.has(value)) {
      errors.push({
        key,
        message: `${key} must not use the checked-in placeholder value.`,
      });
    }
  }

  const databaseUrl = readValue(env, 'DATABASE_URL');
  if (databaseUrl && isLocalDatabaseUrl(databaseUrl)) {
    errors.push({
      key: 'DATABASE_URL',
      message: `DATABASE_URL must not point to a local host for APP_ENV=${appEnv}.`,
    });
  }

  for (const key of apiUrlKeys) {
    const value = readValue(env, key);
    const url = parseUrl(value);

    if (value && (!url || url.protocol !== 'https:')) {
      errors.push({
        key,
        message: `${key} must use https:// for APP_ENV=${appEnv}.`,
      });
      continue;
    }

    if (url && usesExampleHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use an example.com hostname.`,
      });
    }
  }

  for (const key of websocketUrlKeys) {
    const value = readValue(env, key);
    const url = parseUrl(value);

    if (value && (!url || url.protocol !== 'wss:')) {
      errors.push({
        key,
        message: `${key} must use wss:// for APP_ENV=${appEnv}.`,
      });
      continue;
    }

    if (url && usesExampleHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use an example.com hostname.`,
      });
    }
  }

  return { appEnv, loadedFiles, errors };
}

function readValue(env, key) {
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function parseUrl(value) {
  if (!value) {
    return null;
  }

  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalDatabaseUrl(value) {
  const url = parseUrl(value);

  if (!url) {
    return false;
  }

  return localDatabaseHosts.has(url.hostname.toLowerCase());
}

function usesExampleHostname(url) {
  return url.hostname.toLowerCase().endsWith('example.com');
}

function formatLoadedFiles(rootDir, loadedFiles) {
  if (loadedFiles.length === 0) {
    return 'none';
  }

  return loadedFiles
    .map((filePath) => path.relative(rootDir, filePath))
    .join(', ');
}

function runCli() {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(currentDir, '..');
  const { appEnv, env, loadedFiles } = loadEnvironmentConfig(rootDir);
  const result = validateProductionReadiness({ appEnv, env, loadedFiles });

  if (result.errors.length > 0) {
    console.error(`Production readiness check failed for APP_ENV=${appEnv}:`);

    for (const error of result.errors) {
      console.error(`- ${error.message}`);
    }

    process.exit(1);
  }

  console.log(`Production readiness check passed for APP_ENV=${appEnv}.`);
  console.log(`Loaded env files: ${formatLoadedFiles(rootDir, loadedFiles)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
