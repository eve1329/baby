import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const databaseUrl = resolveTestDatabaseUrl('test-health-secret');

describe('GET /health', () => {
  const apps: Array<ReturnType<typeof buildApp>> = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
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
});
