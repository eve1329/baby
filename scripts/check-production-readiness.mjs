import { isIP } from 'node:net';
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
const defaultDatabasePasswords = new Set([
  'change-me',
  'changeme',
  'password',
  'postgres',
  'replace-me',
  'replace-with-a-real-database-password',
]);
const reservedPlaceholderDomains = [
  'example.com',
  'example.net',
  'example.org',
];
const reservedPlaceholderTlds = [
  'example',
  'invalid',
  'test',
];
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
  const parsedDatabaseUrl = parseUrl(databaseUrl);

  if (databaseUrl && !parsedDatabaseUrl) {
    errors.push({
      key: 'DATABASE_URL',
      message: `DATABASE_URL must be a valid URL for APP_ENV=${appEnv}.`,
    });
  } else if (parsedDatabaseUrl) {
    if (isLocalDatabaseUrl(parsedDatabaseUrl)) {
      errors.push({
        key: 'DATABASE_URL',
        message: `DATABASE_URL must not point to a local host for APP_ENV=${appEnv}.`,
      });
    } else if (usesDefaultDatabasePassword(parsedDatabaseUrl)) {
      errors.push({
        key: 'DATABASE_URL',
        message: 'DATABASE_URL must not use a default or placeholder database password.',
      });
    }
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

    if (url && usesReservedPlaceholderHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use a reserved placeholder hostname.`,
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

    if (url && usesReservedPlaceholderHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use a reserved placeholder hostname.`,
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

function isLocalDatabaseUrl(url) {
  return isLocalDatabaseHostname(url.hostname);
}

function isLocalDatabaseHostname(hostname) {
  const normalized = normalizeHostname(hostname);

  if (normalized === 'localhost' || normalized.endsWith('.localhost')) {
    return true;
  }

  if (normalized === '0.0.0.0' || normalized === '::1') {
    return true;
  }

  if (isLoopbackIpv4(normalized)) {
    return true;
  }

  const mappedIpv4 = parseMappedIpv6ToIpv4(normalized);
  return mappedIpv4 ? isLoopbackIpv4(mappedIpv4) : false;
}

function normalizeHostname(hostname) {
  return hostname.toLowerCase().replace(/^\[(.*)\]$/, '$1');
}

function isLoopbackIpv4(hostname) {
  if (isIP(hostname) !== 4) {
    return false;
  }

  return Number.parseInt(hostname.split('.', 1)[0], 10) === 127;
}

function parseMappedIpv6ToIpv4(hostname) {
  if (!hostname.startsWith('::ffff:')) {
    return null;
  }

  const tail = hostname.slice('::ffff:'.length);

  if (isIP(tail) === 4) {
    return tail;
  }

  const segments = tail.split(':').map((segment) => Number.parseInt(segment, 16));

  if (
    segments.length !== 2 ||
    segments.some((segment) => Number.isNaN(segment) || segment < 0 || segment > 0xffff)
  ) {
    return null;
  }

  return [
    segments[0] >> 8,
    segments[0] & 0xff,
    segments[1] >> 8,
    segments[1] & 0xff,
  ].join('.');
}

function usesDefaultDatabasePassword(url) {
  const password = decodeUrlComponent(url.password).trim().toLowerCase();
  return defaultDatabasePasswords.has(password);
}

function decodeUrlComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function usesReservedPlaceholderHostname(url) {
  const hostname = url.hostname.toLowerCase();

  return (
    reservedPlaceholderDomains.some((domain) => isHostnameOrSubdomain(hostname, domain)) ||
    reservedPlaceholderTlds.some((tld) => hostname === tld || hostname.endsWith(`.${tld}`))
  );
}

function isHostnameOrSubdomain(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`);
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

const cliEntryPath = process.argv[1];

if (cliEntryPath && import.meta.url === pathToFileURL(path.resolve(cliEntryPath)).href) {
  runCli();
}
