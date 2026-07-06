import Fastify from 'fastify';
import { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { registerHealthRoutes } from '../src/routes/health.js';
import {
  resetDatabase,
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const databaseUrl = resolveTestDatabaseUrl('test-health-secret');

describe('health routes', () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  const pools: Pool[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(pools.splice(0).map((pool) => pool.end()));
  });

  it('returns the api health payload', async () => {
    runDatabaseInitialization(databaseUrl);

    const app = buildApp({
      databaseUrl,
      tokenSecret: 'test-health-secret',
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      service: 'api',
    });
  });

  it('returns ready when the database is reachable and migrations are current', async () => {
    runDatabaseInitialization(databaseUrl);

    const app = buildApp({
      databaseUrl,
      tokenSecret: 'test-health-secret',
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/ready',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      service: 'api',
    });
  });

  it('returns not_ready when the database schema is not initialized', async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    pools.push(pool);
    await resetDatabase(pool);

    const app = Fastify({ logger: false });
    await registerHealthRoutes(app, { pool });
    apps.push(app);

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/ready',
      });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        status: 'not_ready',
        service: 'api',
        reason: 'database_not_initialized',
      });
    } finally {
      runDatabaseInitialization(databaseUrl);
    }

    const restoredSchemaResult = await pool.query<{ exists: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.tables
        WHERE table_schema = current_schema()
          AND table_name = 'sharing_consents'
      ) AS exists
    `);

    expect(restoredSchemaResult.rows[0]?.exists).toBe(true);
  });
});
