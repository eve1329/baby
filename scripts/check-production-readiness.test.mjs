import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { validateProductionReadiness } from './check-production-readiness.mjs';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function validProductionEnv(overrides = {}) {
  return {
    DATABASE_URL: 'postgresql://baby:secret@db.internal:5432/baby',
    AUTH_TOKEN_SECRET: 'prod-auth-secret-with-enough-length',
    AMAP_WEB_SERVICE_KEY: 'prod-amap-key',
    MOBILE_API_BASE_URL_IOS: 'https://api.baby.example.internal',
    MOBILE_API_BASE_URL_ANDROID: 'https://api.baby.example.internal',
    MOBILE_WS_BASE_URL_IOS: 'wss://api.baby.example.internal',
    MOBILE_WS_BASE_URL_ANDROID: 'wss://api.baby.example.internal',
    ...overrides,
  };
}

function messagesFor(appEnv, env) {
  return validateProductionReadiness({
    appEnv,
    env,
    loadedFiles: [],
  }).errors.map((error) => error.message);
}

describe('validateProductionReadiness', () => {
  it('rejects dev because deploy preflight only applies to non-dev environments', () => {
    assert.deepEqual(messagesFor('dev', validProductionEnv()), [
      'APP_ENV must be staging or production for deployment readiness checks.',
    ]);
  });

  it('accepts a production-shaped environment', () => {
    const result = validateProductionReadiness({
      appEnv: 'production',
      env: validProductionEnv(),
      loadedFiles: ['/repo/config/environments/production.env'],
    });

    assert.deepEqual(result.errors, []);
    assert.equal(result.appEnv, 'production');
    assert.deepEqual(result.loadedFiles, ['/repo/config/environments/production.env']);
  });

  it('rejects placeholder auth secrets', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          AUTH_TOKEN_SECRET: 'replace-me-production-secret',
        }),
      ),
      ['AUTH_TOKEN_SECRET must not use the checked-in placeholder value.'],
    );
  });

  it('rejects placeholder AMap keys', () => {
    assert.deepEqual(
      messagesFor(
        'staging',
        validProductionEnv({
          AMAP_WEB_SERVICE_KEY: 'replace-me-staging-amap-key',
        }),
      ),
      ['AMAP_WEB_SERVICE_KEY must not use the checked-in placeholder value.'],
    );
  });

  it('rejects localhost database URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:54329/baby',
        }),
      ),
      ['DATABASE_URL must not point to a local host for APP_ENV=production.'],
    );
  });

  it('rejects malformed database URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'not-a-url',
        }),
      ),
      ['DATABASE_URL must be a valid URL for APP_ENV=production.'],
    );
  });

  it('rejects .localhost database hostnames outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://postgres:postgres@db.localhost:5432/baby',
        }),
      ),
      ['DATABASE_URL must not point to a local host for APP_ENV=production.'],
    );
  });

  it('rejects any 127.0.0.0/8 database host outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://postgres:postgres@127.1.2.3:5432/baby',
        }),
      ),
      ['DATABASE_URL must not point to a local host for APP_ENV=production.'],
    );
  });

  it('rejects IPv6-mapped loopback database URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://postgres:postgres@[::ffff:127.0.0.1]:5432/baby',
        }),
      ),
      ['DATABASE_URL must not point to a local host for APP_ENV=production.'],
    );
  });

  it('rejects default database passwords outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://baby:change-me@db.internal:5432/baby',
        }),
      ),
      ['DATABASE_URL must not use a default or placeholder database password.'],
    );
  });

  it('rejects insecure mobile API URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          MOBILE_API_BASE_URL_IOS: 'http://api.baby.example.internal',
        }),
      ),
      ['MOBILE_API_BASE_URL_IOS must use https:// for APP_ENV=production.'],
    );
  });

  it('rejects insecure mobile WebSocket URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'staging',
        validProductionEnv({
          MOBILE_WS_BASE_URL_ANDROID: 'ws://api.baby.example.internal',
        }),
      ),
      ['MOBILE_WS_BASE_URL_ANDROID must use wss:// for APP_ENV=staging.'],
    );
  });

  it('rejects reserved mobile placeholder hostnames', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          MOBILE_API_BASE_URL_ANDROID: 'https://api.your-domain.example',
          MOBILE_WS_BASE_URL_ANDROID: 'wss://api.your-domain.test',
        }),
      ),
      [
        'MOBILE_API_BASE_URL_ANDROID must not use a reserved placeholder hostname.',
        'MOBILE_WS_BASE_URL_ANDROID must not use a reserved placeholder hostname.',
      ],
    );
  });

  it('reports every missing required value', () => {
    assert.deepEqual(messagesFor('production', {}), [
      'DATABASE_URL is required for APP_ENV=production.',
      'AUTH_TOKEN_SECRET is required for APP_ENV=production.',
      'AMAP_WEB_SERVICE_KEY is required for APP_ENV=production.',
      'MOBILE_API_BASE_URL_IOS is required for APP_ENV=production.',
      'MOBILE_API_BASE_URL_ANDROID is required for APP_ENV=production.',
      'MOBILE_WS_BASE_URL_IOS is required for APP_ENV=production.',
      'MOBILE_WS_BASE_URL_ANDROID is required for APP_ENV=production.',
    ]);
  });

  it('is safe to import without a CLI entry path', () => {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', "await import('./scripts/check-production-readiness.mjs')"],
      {
        cwd: rootDir,
        encoding: 'utf8',
      },
    );

    assert.equal(result.status, 0, result.stderr || result.stdout);
  });
});
