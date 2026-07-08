import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type {
  AcceptPairingInvitationResponse,
  AuthSuccessResponse,
  CreatePairingInvitationResponse,
  LocationReverseGeocodeResponse,
  LocationStreamEvent,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  SharingStateResponse,
} from '@baby/shared';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const testTokenSecret = 'test-location-secret';
const databaseUrl = resolveTestDatabaseUrl(testTokenSecret);
const defaultPassword = '***********!';
const mockedFetch = vi.fn<typeof fetch>();

type Credentials = {
  email: string;
  password?: string;
  deviceId: string;
  platform: 'ios' | 'android';
  deviceLabel: string;
};

type LocationPlaceResponse = {
  place: {
    id: string;
    pairingId: string;
    label: string;
    kind: 'home' | 'common';
    latitude: number;
    longitude: number;
    radiusMeters: number;
    arrivalReminderEnabled: boolean;
    departureReminderEnabled: boolean;
    isActive: boolean;
    createdAt: string;
    updatedAt: string;
  };
};

type LocationPlacesResponse = {
  places: LocationPlaceResponse['place'][];
};

type LocationReminderEventsResponse = {
  events: Array<{
    id: string;
    placeId: string;
    pairingId: string;
    userId: string;
    kind: 'arrival' | 'departure';
    triggeredAt: string;
    capturedAt: string;
  }>;
};

describe('location sync and history flows', () => {
  let app: FastifyInstance;
  let pool: Pool;
  let wsBaseUrl: string;

  beforeAll(async () => {
    vi.stubGlobal('fetch', mockedFetch);

    pool = new Pool({
      connectionString: databaseUrl,
    });

    runDatabaseInitialization(databaseUrl);

    app = buildApp({
      amapWebServiceKey: 'test-amap-key',
      databaseUrl,
      tokenSecret: testTokenSecret,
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

  afterEach(() => {
    mockedFetch.mockReset();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await app?.close();
    await pool?.end();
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

  it('reverse geocodes coordinates through the authenticated location endpoint', async () => {
    const { viewer } = await createSharedPair(app);

    mockedFetch.mockResolvedValue(new Response(JSON.stringify({
      status: '1',
      info: 'OK',
      regeocode: {
        formatted_address: '上海市黄浦区外滩',
        addressComponent: {
          country: '中国',
          province: '上海市',
          city: [],
          district: '黄浦区',
          township: '',
          adcode: '310101',
          neighborhood: { name: '外滩' },
          building: { name: '' },
        },
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    }));

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<LocationReverseGeocodeResponse>()).toEqual({
      provider: 'amap',
      formattedAddress: '上海市黄浦区外滩',
      country: '中国',
      province: '上海市',
      city: null,
      district: '黄浦区',
      township: null,
      adcode: '310101',
      neighborhood: '外滩',
      building: null,
    });
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    const [requestUrl, requestOptions] = mockedFetch.mock.calls[0] ?? [];
    const amapUrl = requestUrl instanceof URL
      ? requestUrl
      : new URL(String(requestUrl));

    expect(amapUrl.origin).toBe('https://restapi.amap.com');
    expect(amapUrl.pathname).toBe('/v3/geocode/regeo');
    expect(amapUrl.searchParams.get('key')).toBe('test-amap-key');
    expect(amapUrl.searchParams.get('location')).toBe('121.4737,31.2304');
    expect(amapUrl.searchParams.get('extensions')).toBe('base');
    expect(requestOptions).toMatchObject({
      headers: {
        Accept: 'application/json',
      },
    });
  });

  it('treats empty AMap nested name arrays as absent optional fields', async () => {
    const { viewer } = await createSharedPair(app);

    mockedFetch.mockResolvedValue(new Response(JSON.stringify({
      status: '1',
      info: 'OK',
      infocode: '10000',
      regeocode: {
        formatted_address: '上海市黄浦区南京东路街道上海市人民政府',
        addressComponent: {
          country: '中国',
          province: '上海市',
          city: [],
          district: '黄浦区',
          township: '南京东路街道',
          adcode: '310101',
          neighborhood: { name: [], type: [] },
          building: {
            name: '上海市人民政府',
            type: '政府机构及社会团体;政府机关;省直辖市级政府及事业单位',
          },
        },
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    }));

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json<LocationReverseGeocodeResponse>()).toMatchObject({
      provider: 'amap',
      formattedAddress: '上海市黄浦区南京东路街道上海市人民政府',
      neighborhood: null,
      building: '上海市人民政府',
    });
  });

  it('rejects invalid reverse-geocode coordinates before calling AMap', async () => {
    const { viewer } = await createSharedPair(app);

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=999&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(400);
    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('returns a controlled 502 when AMap returns malformed truthy payload fields', async () => {
    const { viewer } = await createSharedPair(app);

    mockedFetch.mockResolvedValue(new Response(JSON.stringify({
      status: '1',
      info: 'OK',
      regeocode: {
        formatted_address: '上海市黄浦区外滩',
        addressComponent: {
          country: 123,
        },
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    }));

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({
      message: 'AMap reverse geocoding is unavailable right now.',
    });
  });

  it('returns a controlled 502 when AMap returns a blank formatted address', async () => {
    const { viewer } = await createSharedPair(app);

    mockedFetch.mockResolvedValue(new Response(JSON.stringify({
      status: '1',
      info: 'OK',
      regeocode: {
        formatted_address: '   ',
        addressComponent: {
          country: '中国',
        },
      },
    }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    }));

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({
      message: 'AMap reverse geocoding is unavailable right now.',
    });
  });

  it('returns a controlled 502 when AMap returns a null payload', async () => {
    const { viewer } = await createSharedPair(app);

    mockedFetch.mockResolvedValue(new Response('null', {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
      },
    }));

    const response = await app.inject({
      method: 'GET',
      url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
      headers: bearer(viewer.accessToken),
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({
      message: 'AMap reverse geocoding is unavailable right now.',
    });
  });

  it.each([
    {
      caseName: 'an array-valued address component',
      payload: {
        status: '1',
        info: 'OK',
        regeocode: {
          formatted_address: '上海市黄浦区外滩',
          addressComponent: [],
        },
      },
    },
    {
      caseName: 'an array-valued neighborhood object',
      payload: {
        status: '1',
        info: 'OK',
        regeocode: {
          formatted_address: '上海市黄浦区外滩',
          addressComponent: {
            country: '中国',
            neighborhood: [],
          },
        },
      },
    },
  ])(
    'returns a controlled 502 when AMap returns %s',
    async ({ payload }) => {
      const { viewer } = await createSharedPair(app);

      mockedFetch.mockResolvedValue(new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
        },
      }));

      const response = await app.inject({
        method: 'GET',
        url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
        headers: bearer(viewer.accessToken),
      });

      expect(response.statusCode).toBe(502);
      expect(response.json()).toEqual({
        message: 'AMap reverse geocoding is unavailable right now.',
      });
    },
  );

  it('returns a controlled error when the AMap key is missing', async () => {
    const appWithoutKey = buildApp({
      amapWebServiceKey: null,
      databaseUrl,
      tokenSecret: testTokenSecret,
    });

    await appWithoutKey.ready();

    try {
      const { viewer } = await createSharedPair(appWithoutKey);
      const response = await appWithoutKey.inject({
        method: 'GET',
        url: '/location/reverse-geocode?latitude=31.2304&longitude=121.4737',
        headers: bearer(viewer.accessToken),
      });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({
        message: 'AMap reverse geocoding is not configured.',
      });
    } finally {
      await appWithoutKey.close();
    }
  });

  it('creates, lists, updates, pauses, resumes, and deletes places for the active pairing', async () => {
    const { sender } = await createPairedUsers(app);

    const createPlace = await app.inject({
      method: 'POST',
      url: '/location/places',
      headers: bearer(sender.accessToken),
      payload: {
        label: 'Home',
        kind: 'home',
        latitude: 31.2304,
        longitude: 121.4737,
        radiusMeters: 120,
        arrivalReminderEnabled: true,
        departureReminderEnabled: false,
      },
    });

    expect(createPlace.statusCode).toBe(201);

    const createdPlace = createPlace.json<LocationPlaceResponse>().place;
    expect(createdPlace.label).toBe('Home');
    expect(createdPlace.isActive).toBe(true);

    const listPlaces = await app.inject({
      method: 'GET',
      url: '/location/places',
      headers: bearer(sender.accessToken),
    });

    expect(listPlaces.statusCode).toBe(200);
    expect(listPlaces.json<LocationPlacesResponse>().places).toHaveLength(1);

    const updatePlace = await app.inject({
      method: 'PATCH',
      url: `/location/places/${createdPlace.id}`,
      headers: bearer(sender.accessToken),
      payload: {
        label: 'Apartment',
        radiusMeters: 180,
        departureReminderEnabled: true,
      },
    });

    expect(updatePlace.statusCode).toBe(200);
    expect(updatePlace.json<LocationPlaceResponse>().place).toMatchObject({
      id: createdPlace.id,
      label: 'Apartment',
      radiusMeters: 180,
      departureReminderEnabled: true,
    });

    const pausePlace = await app.inject({
      method: 'POST',
      url: `/location/places/${createdPlace.id}/pause`,
      headers: bearer(sender.accessToken),
    });

    expect(pausePlace.statusCode).toBe(200);
    expect(pausePlace.json<LocationPlaceResponse>().place.isActive).toBe(false);

    const resumePlace = await app.inject({
      method: 'POST',
      url: `/location/places/${createdPlace.id}/resume`,
      headers: bearer(sender.accessToken),
    });

    expect(resumePlace.statusCode).toBe(200);
    expect(resumePlace.json<LocationPlaceResponse>().place.isActive).toBe(true);

    const deletePlace = await app.inject({
      method: 'DELETE',
      url: `/location/places/${createdPlace.id}`,
      headers: bearer(sender.accessToken),
    });

    expect(deletePlace.statusCode).toBe(204);

    const listAfterDelete = await app.inject({
      method: 'GET',
      url: '/location/places',
      headers: bearer(sender.accessToken),
    });

    expect(listAfterDelete.statusCode).toBe(200);
    expect(listAfterDelete.json<LocationPlacesResponse>().places).toEqual([]);
  });

  it('records arrival and departure reminder events when a partner crosses an active place boundary', async () => {
    const { sender, viewer } = await createSharedPair(app);

    const createPlace = await app.inject({
      method: 'POST',
      url: '/location/places',
      headers: bearer(viewer.accessToken),
      payload: {
        label: 'Home',
        kind: 'home',
        latitude: 31.2304,
        longitude: 121.4737,
        radiusMeters: 150,
        arrivalReminderEnabled: true,
        departureReminderEnabled: true,
      },
    });

    expect(createPlace.statusCode).toBe(201);

    const place = createPlace.json<LocationPlaceResponse>().place;

    const baselineUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 31.228,
      longitude: 121.47,
      capturedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
      source: 'debug',
    });

    expect(baselineUpload.statusCode).toBe(201);

    const arrivalUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 31.2304,
      longitude: 121.4737,
      capturedAt: new Date(Date.now() - 60 * 1000).toISOString(),
      source: 'debug',
    });

    expect(arrivalUpload.statusCode).toBe(201);

    const arrivalEvents = await app.inject({
      method: 'GET',
      url: '/location/reminders',
      headers: bearer(viewer.accessToken),
    });

    expect(arrivalEvents.statusCode).toBe(200);
    expect(arrivalEvents.json<LocationReminderEventsResponse>().events[0]).toMatchObject({
      placeId: place.id,
      userId: sender.user.id,
      kind: 'arrival',
    });

    const departureUpload = await uploadLocation(app, sender.accessToken, {
      latitude: 31.228,
      longitude: 121.47,
      capturedAt: new Date().toISOString(),
      source: 'debug',
    });

    expect(departureUpload.statusCode).toBe(201);

    const reminderEvents = await app.inject({
      method: 'GET',
      url: '/location/reminders',
      headers: bearer(viewer.accessToken),
    });

    expect(reminderEvents.statusCode).toBe(200);
    expect(reminderEvents.json<LocationReminderEventsResponse>().events.map((event) => event.kind)).toEqual([
      'departure',
      'arrival',
    ]);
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
