import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resetDatabase,
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
  runDatabaseMigrations,
} from './testConfig.js';

const databaseUrl = resolveTestDatabaseUrl('test-migrations-secret');
const initialSchemaSql = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../migrations/0001_initial_schema.sql',
  ),
  'utf8',
);

describe('database migrations', () => {
  let pool: Pool;
  const apps: FastifyInstance[] = [];

  beforeEach(async () => {
    pool ??= new Pool({
      connectionString: databaseUrl,
    });

    await resetDatabase(pool);
  });

  afterAll(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close().catch(() => undefined)));

    if (pool) {
      await pool.end();
    }
  });

  it('bootstraps the schema on an empty database via the migration command', async () => {
    runDatabaseInitialization(databaseUrl);

    const tables = await pool.query<{ table_name: string }>(
      `
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name IN (
            'schema_migrations',
            'users',
            'devices',
            'sessions',
            'pairings',
            'pairing_members',
            'pairing_invitations',
            'sharing_consents',
            'location_points',
            'location_places',
            'location_reminder_events'
          )
        ORDER BY table_name
      `,
    );

    expect(tables.rows.map((row) => row.table_name)).toEqual([
      'devices',
      'location_places',
      'location_points',
      'location_reminder_events',
      'pairing_invitations',
      'pairing_members',
      'pairings',
      'schema_migrations',
      'sessions',
      'sharing_consents',
      'users',
    ]);

    const migrations = await pool.query<{
      version: string;
      name: string;
    }>('SELECT version, name FROM schema_migrations ORDER BY version');

    expect(migrations.rows).toEqual([
      {
        version: '0001',
        name: 'initial_schema',
      },
    ]);
  });

  it('refuses to start the app when the database has not been migrated', async () => {
    const app = buildApp({
      databaseUrl,
      tokenSecret: 'test-migrations-secret',
    });
    apps.push(app);

    await expect(app.ready()).rejects.toThrow(/not initialized|db:init/i);
  });

  it('adopts a legacy schema into migration history before applying new migrations', async () => {
    await pool.query(initialSchemaSql);

    runDatabaseMigrations(databaseUrl);

    const migrations = await pool.query<{
      version: string;
      name: string;
    }>('SELECT version, name FROM schema_migrations ORDER BY version');

    expect(migrations.rows).toEqual([
      {
        version: '0001',
        name: 'initial_schema',
      },
    ]);
  });
});
