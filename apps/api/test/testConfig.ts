import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { resolveConfig } from '../src/config.js';

const rootDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../..',
);

export function resolveTestDatabaseUrl(tokenSecret: string) {
  const config = resolveConfig({
    tokenSecret,
  });

  if (
    config.environment !== 'dev' &&
    process.env.ALLOW_NON_DEV_TEST_DATABASE !== 'true'
  ) {
    throw new Error(
      `API tests default to APP_ENV=dev. Refusing to use ${config.environment} database without ALLOW_NON_DEV_TEST_DATABASE=true.`,
    );
  }

  return config.databaseUrl;
}

export function runDatabaseMigrations(databaseUrl: string) {
  runDatabaseCommand('db:migrate', databaseUrl);
}

export function runDatabaseInitialization(databaseUrl: string) {
  runDatabaseCommand('db:init', databaseUrl);
}

function runDatabaseCommand(command: 'db:init' | 'db:migrate', databaseUrl: string) {
  const result = spawnSync(
    'npm',
    ['run', command, '--workspace', '@baby/api'],
    {
      cwd: rootDir,
      env: {
        ...process.env,
        APP_ENV: 'dev',
        DATABASE_URL: databaseUrl,
      },
      encoding: 'utf8',
      shell: process.platform === 'win32',
    },
  );

  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
    throw new Error(
      `Failed to run API database command (${command}) for tests.\n${output}`.trim(),
    );
  }
}

export async function resetDatabase(pool: Pool) {
  await pool.query(`
    DROP TABLE IF EXISTS
      schema_migrations,
      location_reminder_events,
      location_places,
      location_points,
      sharing_consents,
      pairing_members,
      pairings,
      pairing_invitations,
      sessions,
      devices,
      users
    CASCADE
  `);
}
