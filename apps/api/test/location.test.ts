import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type {
  AcceptPairingInvitationResponse,
  AuthSuccessResponse,
  CreatePairingInvitationResponse,
  LocationStreamEvent,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  SharingStateResponse,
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
import { resolveConfig } from '../src/config.js';

const databaseUrl = resolveConfig().databaseUrl;
const defaultPassword = '***********!';

type Credentials = {
  email: string;
  password?: string;
  deviceId: string;
  platform: 'ios' | 'android';
  deviceLabel: string;
};

describe('location sync and history flows', () => {
  let app: FastifyInstance;
  let pool: Pool;
  let wsBaseUrl: string;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: databaseUrl,
    });

    app = buildApp({
      databaseUrl,
      tokenSecret: 'test-location-secret',
    });

    await app.ready();
    await app.listen({
      host: '127.0.0.1',
      port: 0,
    });

    const address = app.server.address();

    if (!address || typeof address === 'string') {
      throw new Error('Unable to resolve websocket test address.');
    }

    wsBaseUrl = `ws://127.0.0.1:${(address as AddressInfo).port}`;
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
    await app.close();
    await pool.end();
  });

  it('uploads samples, exposes the newest partner location, and limits history to the last seven days', async () => {
    const { sender, viewer, pairingId } = await createSharedPair(app);

    const now = Date.now();
    const firstRecentCapture = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const newestCapture = new Date(now - 60 * 60 * 1000).toISOString();
    const staleCapture = new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString();

    await insertLocationPoint(pool, {
      pairingId,
      userId: sender.user.id,
      latitude: 1.11,
      longitude: 2.22,
      capturedAt: staleCapture,
    });

    const firstUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 31.2304,
      longitude: 121.4737,
      capturedAt: firstRecentCapture,
      source: 'debug',
    });

    expect(firstUpload.statusCode).toBe(201);

    const secondUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 39.9042,
      longitude: 116.4074,
      capturedAt: newestCapture,
      source: 'debug',
    });

    expect(secondUpload.statusCode).toBe(201);

    const latest = await app.inject({
      method: 'GET',
      url: '/location/latest',
      headers: bearer(viewer.accessToken),
    });

    expect(latest.statusCode).toBe(200);

    const latestPayload = latest.json<PartnerLatestLocationResponse>();
    expect(latestPayload.sharingStatus).toBe('enabled');
    expect(latestPayload.latestLocation?.latitude).toBe(39.9042);
    expect(latestPayload.latestLocation?.longitude).toBe(116.4074);
    expect(latestPayload.latestLocation?.capturedAt).toBe(newestCapture);

    const history = await app.inject({
      method: 'GET',
      url: '/location/history',
      headers: bearer(viewer.accessToken),
    });

    expect(history.statusCode).toBe(200);

    const historyPayload = history.json<PartnerLocationHistoryResponse>();
    expect(historyPayload.sharingStatus).toBe('enabled');
    expect(historyPayload.history.map((entry) => entry.capturedAt)).toEqual([
      newestCapture,
      firstRecentCapture,
    ]);
    expect(historyPayload.history).toHaveLength(2);
  });

  it('streams partner location and sharing updates to a foreground viewer without manual refresh', async () => {
    const { sender, viewer } = await createSharedPair(app);
    const socket = await openLocationSocket(wsBaseUrl, viewer.accessToken);

    try {
      const locationEventPromise = waitForMessage(socket, (event) => {
        return event.type === 'partner-location-updated';
      });

      const upload = uploadLocation(app, sender.accessToken, {
        latitude: 22.3193,
        longitude: 114.1694,
        source: 'debug',
      });

      const locationEvent = await locationEventPromise;

      expect(locationEvent.type).toBe('partner-location-updated');

      if (locationEvent.type !== 'partner-location-updated') {
        throw new Error('Expected partner location event.');
      }

      expect(locationEvent.partner.email).toBe(sender.user.email);
      expect(locationEvent.location.latitude).toBe(22.3193);
      expect(locationEvent.location.longitude).toBe(114.1694);

      const uploadResponse = await upload;
      expect(uploadResponse.statusCode).toBe(201);

      const sharingEventPromise = waitForMessage(socket, (event) => {
        return event.type === 'sharing-state-updated';
      });

      const pauseResponse = await app.inject({
        method: 'POST',
        url: '/sharing/pause',
        headers: bearer(sender.accessToken),
      });

      expect(pauseResponse.statusCode).toBe(200);

      const sharingEvent = await sharingEventPromise;

      expect(sharingEvent.type).toBe('sharing-state-updated');

      if (sharingEvent.type !== 'sharing-state-updated') {
        throw new Error('Expected sharing state update event.');
      }

      expect(sharingEvent.sharingState.partner.status).toBe('paused');
      expect(sharingEvent.sharingState.partner.user.email).toBe(sender.user.email);
    } finally {
      socket.close();
    }
  });

  it('returns explicit hidden states when the partner is not sharing and rejects uploads while paused or revoked', async () => {
    const { sender, viewer } = await createPairedUsers(app);

    const beforeSharingLatest = await app.inject({
      method: 'GET',
      url: '/location/latest',
      headers: bearer(viewer.accessToken),
    });

    expect(beforeSharingLatest.statusCode).toBe(200);
    expect(beforeSharingLatest.json<PartnerLatestLocationResponse>()).toMatchObject({
      sharingStatus: 'disabled',
      latestLocation: null,
    });

    const beforeSharingHistory = await app.inject({
      method: 'GET',
      url: '/location/history',
      headers: bearer(viewer.accessToken),
    });

    expect(beforeSharingHistory.statusCode).toBe(200);
    expect(beforeSharingHistory.json<PartnerLocationHistoryResponse>()).toMatchObject({
      sharingStatus: 'disabled',
      history: [],
    });

    const enableResponse = await app.inject({
      method: 'POST',
      url: '/sharing/enable',
      headers: bearer(sender.accessToken),
    });

    expect(enableResponse.statusCode).toBe(200);

    const enabledSharing = enableResponse.json<SharingStateResponse>();
    expect(enabledSharing.self.status).toBe('enabled');

    const pauseResponse = await app.inject({
      method: 'POST',
      url: '/sharing/pause',
      headers: bearer(sender.accessToken),
    });

    expect(pauseResponse.statusCode).toBe(200);

    const pausedLatest = await app.inject({
      method: 'GET',
      url: '/location/latest',
      headers: bearer(viewer.accessToken),
    });

    expect(pausedLatest.json<PartnerLatestLocationResponse>()).toMatchObject({
      sharingStatus: 'paused',
      latestLocation: null,
    });

    const pausedUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 48.8566,
      longitude: 2.3522,
      source: 'debug',
    });

    expect(pausedUpload.statusCode).toBe(409);
    expect(pausedUpload.json()).toEqual({
      message: 'Enable sharing before uploading location.',
    });

    const revokeResponse = await app.inject({
      method: 'POST',
      url: '/sharing/revoke',
      headers: bearer(sender.accessToken),
    });

    expect(revokeResponse.statusCode).toBe(200);

    const revokedHistory = await app.inject({
      method: 'GET',
      url: '/location/history',
      headers: bearer(viewer.accessToken),
    });

    expect(revokedHistory.json<PartnerLocationHistoryResponse>()).toMatchObject({
      sharingStatus: 'revoked',
      history: [],
    });
  });
});

async function createSharedPair(app: FastifyInstance) {
  const { sender, viewer } = await createPairedUsers(app);

  const enable = await app.inject({
    method: 'POST',
    url: '/sharing/enable',
    headers: bearer(sender.accessToken),
  });

  expect(enable.statusCode).toBe(200);

  const sharingState = enable.json<SharingStateResponse>();

  return {
    sender,
    viewer,
    pairingId: sharingState.pairing.id,
  };
}

async function createPairedUsers(app: FastifyInstance) {
  const sender = await register(app, {
    email: `sender-${randomUUID()}@example.com`,
    deviceId: `sender-${randomUUID()}`,
    platform: 'ios',
    deviceLabel: 'Sender iPhone',
  });
  const viewer = await register(app, {
    email: `viewer-${randomUUID()}@example.com`,
    deviceId: `viewer-${randomUUID()}`,
    platform: 'android',
    deviceLabel: 'Viewer Pixel',
  });

  const invitation = await createInvitation(app, sender.accessToken, viewer.user.email);
  await acceptInvitation(app, viewer.accessToken, invitation.invitation.id);

  return {
    sender,
    viewer,
  };
}

async function register(app: FastifyInstance, credentials: Credentials) {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: {
      email: credentials.email,
      password: credentials.password ?? defaultPassword,
      deviceId: credentials.deviceId,
      platform: credentials.platform,
      deviceLabel: credentials.deviceLabel,
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<AuthSuccessResponse>();
}

async function createInvitation(
  app: FastifyInstance,
  accessToken: string,
  inviteeEmail: string,
) {
  const response = await app.inject({
    method: 'POST',
    url: '/pairing/invitations',
    headers: bearer(accessToken),
    payload: {
      inviteeEmail,
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<CreatePairingInvitationResponse>();
}

async function acceptInvitation(
  app: FastifyInstance,
  accessToken: string,
  invitationId: string,
) {
  const response = await app.inject({
    method: 'POST',
    url: `/pairing/invitations/${invitationId}/accept`,
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<AcceptPairingInvitationResponse>();
}

async function uploadLocation(
  app: FastifyInstance,
  accessToken: string,
  payload: {
    latitude: number;
    longitude: number;
    capturedAt?: string;
    source: 'device' | 'debug';
  },
) {
  return app.inject({
    method: 'POST',
    url: '/location/upload',
    headers: bearer(accessToken),
    payload,
  });
}

async function insertLocationPoint(
  pool: Pool,
  input: {
    pairingId: string;
    userId: string;
    latitude: number;
    longitude: number;
    capturedAt: string;
  },
) {
  await pool.query(
    `
      INSERT INTO location_points (
        id,
        pairing_id,
        user_id,
        latitude,
        longitude,
        accuracy_meters,
        source,
        captured_at,
        received_at
      )
      VALUES ($1, $2, $3, $4, $5, NULL, 'debug', $6, $6)
    `,
    [
      randomUUID(),
      input.pairingId,
      input.userId,
      input.latitude,
      input.longitude,
      input.capturedAt,
    ],
  );
}

function bearer(accessToken: string) {
  return {
    authorization: `Bearer ${accessToken}`,
  };
}

async function openLocationSocket(baseUrl: string, accessToken: string) {
  return await new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(
      `${baseUrl}/location/stream?accessToken=${encodeURIComponent(accessToken)}`,
    );
    const timeout = setTimeout(() => {
      reject(new Error('Timed out opening websocket.'));
    }, 5_000);

    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve(socket);
    });
    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('Websocket connection failed.'));
    });
  });
}

async function waitForMessage(
  socket: WebSocket,
  predicate: (event: LocationStreamEvent) => boolean,
) {
  return await new Promise<LocationStreamEvent>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error('Timed out waiting for websocket message.'));
    }, 5_000);

    const handler = (rawEvent: MessageEvent<string>) => {
      const payload = JSON.parse(rawEvent.data) as LocationStreamEvent;

      if (!predicate(payload)) {
        return;
      }

      clearTimeout(timeout);
      socket.removeEventListener('message', handler as EventListener);
      resolve(payload);
    };

    socket.addEventListener('message', handler as EventListener);
  });
}
