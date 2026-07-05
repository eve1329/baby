import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type {
  AuthSessionState,
  AuthSuccessResponse,
} from '@baby/shared';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const testTokenSecret = 'test-auth-secret';
const databaseUrl = resolveTestDatabaseUrl(testTokenSecret);
const defaultPassword = 'Password123!';

type Credentials = {
  email: string;
  password?: string;
  deviceId: string;
  platform: 'ios' | 'android';
  deviceLabel: string;
};

describe('auth session lifecycle', () => {
  let app: FastifyInstance;
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: databaseUrl,
    });

    runDatabaseInitialization(databaseUrl);

    app = buildApp({
      databaseUrl,
      tokenSecret: testTokenSecret,
    });

    await app.ready();
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE TABLE
        sharing_consents,
        pairing_members,
        pairings,
        pairing_invitations,
        sessions,
        devices,
        users
      CASCADE
    `);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('registers a user and immediately creates a device session', async () => {
    const response = await register(app, {
      email: 'Fresh.User@example.com',
      deviceId: 'ios-device-1',
      platform: 'ios',
      deviceLabel: 'iPhone 16 Simulator',
    });

    expect(response.statusCode).toBe(201);

    const payload = response.json<AuthSuccessResponse>();

    expect(payload.user.email).toBe('fresh.user@example.com');
    expect(payload.session.deviceId).toBe('ios-device-1');
    expect(payload.session.platform).toBe('ios');
    expect(payload.accessToken).toEqual(expect.any(String));
    expect(payload.refreshToken).toEqual(expect.any(String));
    expect(payload.pairing).toBeNull();

    const me = await getSession(app, payload.accessToken);

    expect(me.statusCode).toBe(200);
    expect(me.json<AuthSessionState>()).toEqual({
      user: payload.user,
      session: payload.session,
      pairing: null,
    });
  });

  it('rejects duplicate registration without creating another session', async () => {
    const first = await register(app, {
      email: 'duplicate@example.com',
      deviceId: 'ios-device-1',
      platform: 'ios',
      deviceLabel: 'Primary Device',
    });
    expect(first.statusCode).toBe(201);

    const duplicate = await register(app, {
      email: 'duplicate@example.com',
      deviceId: 'ios-device-2',
      platform: 'ios',
      deviceLabel: 'Secondary Device',
    });

    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toEqual({
      message: 'An account with this email already exists.',
    });
  });

  it('logs in with valid credentials and rejects invalid ones', async () => {
    await register(app, {
      email: 'login@example.com',
      deviceId: 'ios-device-1',
      platform: 'ios',
      deviceLabel: 'Primary Device',
    });

    const invalid = await login(app, {
      email: 'login@example.com',
      password: 'WrongPassword123!',
      deviceId: 'ios-device-2',
      platform: 'android',
      deviceLabel: 'Pixel 9',
    });

    expect(invalid.statusCode).toBe(401);
    expect(invalid.json()).toEqual({
      message: 'Invalid email or password.',
    });

    const valid = await login(app, {
      email: 'login@example.com',
      deviceId: 'ios-device-2',
      platform: 'android',
      deviceLabel: 'Pixel 9',
    });

    expect(valid.statusCode).toBe(200);

    const payload = valid.json<AuthSuccessResponse>();
    expect(payload.user.email).toBe('login@example.com');
    expect(payload.session.deviceId).toBe('ios-device-2');
    expect(payload.session.platform).toBe('android');
  });

  it('rotates refresh tokens and invalidates the old refresh token', async () => {
    const registration = await register(app, {
      email: 'refresh@example.com',
      deviceId: 'ios-device-1',
      platform: 'ios',
      deviceLabel: 'Refresh Device',
    });

    const initial = registration.json<AuthSuccessResponse>();

    const refresh = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: {
        refreshToken: initial.refreshToken,
      },
    });

    expect(refresh.statusCode).toBe(200);

    const refreshed = refresh.json<AuthSuccessResponse>();
    expect(refreshed.refreshToken).not.toBe(initial.refreshToken);
    expect(refreshed.session.id).toBe(initial.session.id);

    const reused = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      payload: {
        refreshToken: initial.refreshToken,
      },
    });

    expect(reused.statusCode).toBe(401);
    expect(reused.json()).toEqual({
      message: 'Session expired. Please log in again.',
    });
  });

  it('logs out only the current device session', async () => {
    await register(app, {
      email: 'multidevice@example.com',
      deviceId: 'shared-account-ios',
      platform: 'ios',
      deviceLabel: 'iPhone',
    });

    const secondLogin = await login(app, {
      email: 'multidevice@example.com',
      deviceId: 'shared-account-android',
      platform: 'android',
      deviceLabel: 'Pixel',
    });

    const deviceTwo = secondLogin.json<AuthSuccessResponse>();

    const firstLogin = await login(app, {
      email: 'multidevice@example.com',
      deviceId: 'shared-account-ios',
      platform: 'ios',
      deviceLabel: 'iPhone',
    });

    const deviceOne = firstLogin.json<AuthSuccessResponse>();

    const logout = await app.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: bearer(deviceOne.accessToken),
    });

    expect(logout.statusCode).toBe(204);

    const loggedOutMe = await getSession(app, deviceOne.accessToken);
    expect(loggedOutMe.statusCode).toBe(401);

    const stillActiveMe = await getSession(app, deviceTwo.accessToken);
    expect(stillActiveMe.statusCode).toBe(200);
    expect(stillActiveMe.json<AuthSessionState>().session.deviceId).toBe(
      'shared-account-android',
    );
  });

  it('requires authentication for protected session access', async () => {
    const unauthenticated = await app.inject({
      method: 'GET',
      url: '/auth/session/me',
    });

    expect(unauthenticated.statusCode).toBe(401);
    expect(unauthenticated.json()).toEqual({
      message: 'Authentication required.',
    });
  });

  it('returns unauthenticated after the backing session is revoked', async () => {
    const registration = await register(app, {
      email: 'revoked@example.com',
      deviceId: 'revoked-device',
      platform: 'ios',
      deviceLabel: 'Revoked Device',
    });

    const payload = registration.json<AuthSuccessResponse>();

    await pool.query(
      'UPDATE sessions SET revoked_at = NOW(), updated_at = NOW() WHERE id = $1',
      [payload.session.id],
    );

    const me = await getSession(app, payload.accessToken);

    expect(me.statusCode).toBe(401);
    expect(me.json()).toEqual({
      message: 'Authentication required.',
    });
  });
});

async function register(app: FastifyInstance, credentials: Credentials) {
  return app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: {
      ...credentials,
      password: credentials.password ?? defaultPassword,
    },
  });
}

async function login(app: FastifyInstance, credentials: Credentials) {
  return app.inject({
    method: 'POST',
    url: '/auth/login',
    payload: {
      ...credentials,
      password: credentials.password ?? defaultPassword,
    },
  });
}

async function getSession(app: FastifyInstance, accessToken: string) {
  return app.inject({
    method: 'GET',
    url: '/auth/session/me',
    headers: bearer(accessToken),
  });
}

function bearer(accessToken: string) {
  return {
    authorization: `Bearer ${accessToken}`,
    'x-request-id': randomUUID(),
  };
}
