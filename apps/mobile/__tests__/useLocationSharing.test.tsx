/**
 * @format
 */

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { useLocationSharing } from '../src/location/useLocationSharing';
import type { createAuthApi } from '../src/auth/api';
import type {
  ActivePairingSummary,
  AuthSuccessResponse,
  LocationPointSummary,
  LocationReverseGeocodeResponse,
  PartnerLatestLocationResponse,
  SharingStateResponse,
  SharingStatus,
} from '../src/auth/types';

jest.mock('@react-native-community/geolocation', () => ({
  clearWatch: jest.fn(),
  getCurrentPosition: jest.fn(),
  requestAuthorization: jest.fn(() => 'granted'),
  stopObserving: jest.fn(),
  watchPosition: jest.fn(() => 1),
}));

jest.mock('../src/config/runtime', () => ({
  resolveWsBaseUrl: jest.fn(() => 'ws://127.0.0.1:3110'),
}));

jest.mock('../src/location/storage', () => ({
  loadPendingLocationUploads: jest.fn(async () => []),
  savePendingLocationUploads: jest.fn(async () => undefined),
}));

type LocationApi = ReturnType<typeof createAuthApi>;
type HookResult = ReturnType<typeof useLocationSharing>;
type HookSnapshot = {
  address: string | null;
  latestId: string | null;
};

const baseTimestamp = '2026-05-24T00:00:00.000Z';
const laterTimestamp = '2026-05-24T12:00:00.000Z';
const originalWebSocket = globalThis.WebSocket;

class MockWebSocket {
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;

  constructor(readonly url: string) {}

  close() {
    this.onclose?.();
  }
}

beforeEach(() => {
  jest.clearAllMocks();
  globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;
});

afterEach(() => {
  globalThis.WebSocket = originalWebSocket;
});

test('does not render a previous address for a newly loaded latest point', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const firstPoint = createLocationPoint({
    id: 'point-a',
    latitude: 31.2304,
    longitude: 121.4737,
    source: 'debug',
  });
  const nextPoint = createLocationPoint({
    id: 'point-b',
    latitude: 39.9042,
    longitude: 116.4074,
    source: 'debug',
  });
  const firstAddress = createAddress('Point A Address');
  const firstReverseGeocode = createDeferred<LocationReverseGeocodeResponse>();
  const nextReverseGeocode = createDeferred<LocationReverseGeocodeResponse>();
  const api = createApi({
    latestLocations: [
      createLatestLocationResponse({ latestLocation: firstPoint, pairing, partnerUser }),
      createLatestLocationResponse({ latestLocation: nextPoint, pairing, partnerUser }),
    ],
    reverseGeocode: jest
      .fn()
      .mockReturnValueOnce(firstReverseGeocode.promise)
      .mockReturnValueOnce(nextReverseGeocode.promise),
    sharingState,
  });
  const snapshots: HookSnapshot[] = [];
  const latestResult = { current: null as HookResult | null };

  await renderHookProbe({
    api,
    latestResult,
    onRender: (snapshot) => snapshots.push(snapshot),
    session,
    sharingState,
  });

  await waitForExpect(() => {
    expect(api.reverseGeocodeLocation).toHaveBeenCalledTimes(1);
  });

  await act(async () => {
    firstReverseGeocode.resolve(firstAddress);
    await flush();
  });

  await waitForExpect(() => {
    expect(lastSnapshot(snapshots)).toMatchObject({
      address: 'Point A Address',
      latestId: 'point-a',
    });
  });

  snapshots.length = 0;

  await act(async () => {
    await latestResult.current?.refreshLocationState();
    await flush();
  });

  expect(snapshots).not.toContainEqual({
    address: 'Point A Address',
    latestId: 'point-b',
  });
});

test('retries reverse geocoding after a same-point refresh cancels the prior request', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const latestPoint = createLocationPoint({
    id: 'point-a',
    latitude: 31.2304,
    longitude: 121.4737,
    source: 'debug',
  });
  const firstReverseGeocode = createDeferred<LocationReverseGeocodeResponse>();
  const secondReverseGeocode = createDeferred<LocationReverseGeocodeResponse>();
  const api = createApi({
    latestLocations: [
      createLatestLocationResponse({ latestLocation: latestPoint, pairing, partnerUser }),
      createLatestLocationResponse({ latestLocation: latestPoint, pairing, partnerUser }),
    ],
    reverseGeocode: jest
      .fn()
      .mockReturnValueOnce(firstReverseGeocode.promise)
      .mockReturnValueOnce(secondReverseGeocode.promise),
    sharingState,
  });
  const snapshots: HookSnapshot[] = [];
  const latestResult = { current: null as HookResult | null };

  await renderHookProbe({
    api,
    latestResult,
    onRender: (snapshot) => snapshots.push(snapshot),
    session,
    sharingState,
  });

  await waitForExpect(() => {
    expect(api.reverseGeocodeLocation).toHaveBeenCalledTimes(1);
  });

  await act(async () => {
    await latestResult.current?.refreshLocationState();
    await flush();
  });

  await waitForExpect(() => {
    expect(api.reverseGeocodeLocation).toHaveBeenCalledTimes(2);
  });

  await act(async () => {
    firstReverseGeocode.resolve(createAddress('Cancelled Address'));
    secondReverseGeocode.resolve(createAddress('Retried Address'));
    await flush();
  });

  await waitForExpect(() => {
    expect(lastSnapshot(snapshots)).toMatchObject({
      address: 'Retried Address',
      latestId: 'point-a',
    });
  });
});

test('delegates reverse-geocode authentication failures to the auth error handler', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const authError = new Error('Session expired. Please log in again.');
  const onAuthError = jest.fn(async () => null);
  const api = createApi({
    latestLocations: [
      createLatestLocationResponse({
        latestLocation: createLocationPoint({
          id: 'point-a',
          latitude: 31.2304,
          longitude: 121.4737,
          source: 'debug',
        }),
        pairing,
        partnerUser,
      }),
    ],
    reverseGeocode: jest.fn(async () => {
      throw authError;
    }),
    sharingState,
  });

  await renderHookProbe({
    api,
    onAuthError,
    session,
    sharingState,
  });

  await waitForExpect(() => {
    expect(onAuthError).toHaveBeenCalledWith(
      authError,
      'Unable to resolve the latest partner address right now.',
    );
  });
});

function HookProbe({
  api,
  latestResult,
  onAuthError,
  onRender,
  session,
  sharingState,
}: {
  api: LocationApi;
  latestResult?: { current: HookResult | null };
  onAuthError: (error: unknown, fallbackMessage: string) => Promise<string | null>;
  onRender: (snapshot: HookSnapshot) => void;
  session: AuthSuccessResponse;
  sharingState: SharingStateResponse;
}) {
  const result = useLocationSharing({
    api,
    onAuthError,
    onSharingStateSync: jest.fn(),
    session,
    sharingState,
  });

  if (latestResult) {
    latestResult.current = result;
  }

  onRender({
    address: result.latestLocationAddress?.formattedAddress ?? null,
    latestId: result.latestLocation?.latestLocation?.id ?? null,
  });

  return null;
}

async function renderHookProbe({
  api,
  latestResult,
  onAuthError = jest.fn(async () => null),
  onRender = jest.fn(),
  session,
  sharingState,
}: {
  api: LocationApi;
  latestResult?: { current: HookResult | null };
  onAuthError?: (error: unknown, fallbackMessage: string) => Promise<string | null>;
  onRender?: (snapshot: HookSnapshot) => void;
  session: AuthSuccessResponse;
  sharingState: SharingStateResponse;
}) {
  let renderer: ReactTestRenderer.ReactTestRenderer | null = null;

  await act(async () => {
    renderer = ReactTestRenderer.create(
      <HookProbe
        api={api}
        latestResult={latestResult}
        onAuthError={onAuthError}
        onRender={onRender}
        session={session}
        sharingState={sharingState}
      />,
    );
    await flush();
  });

  return renderer;
}

function createApi({
  latestLocations,
  reverseGeocode,
  sharingState,
}: {
  latestLocations: PartnerLatestLocationResponse[];
  reverseGeocode: jest.Mock;
  sharingState: SharingStateResponse;
}): jest.Mocked<LocationApi> {
  return {
    acceptPairingInvitation: jest.fn(),
    createPairingInvitation: jest.fn(),
    enableSharing: jest.fn(),
    getActivePairing: jest.fn(),
    getLocationPlaces: jest.fn(async () => ({ places: [] })),
    getLocationReminderEvents: jest.fn(async () => ({ events: [] })),
    getLatestPartnerLocation: jest.fn(async () => {
      const nextLocation = latestLocations.shift();

      if (!nextLocation) {
        throw new Error('No latest location queued.');
      }

      return nextLocation;
    }),
    getPairingInvitation: jest.fn(),
    getPartnerLocationHistory: jest.fn(async () => ({
      history: [],
      pairing: sharingState.pairing,
      partner: sharingState.partner.user,
      serverTime: laterTimestamp,
      sharingStatus: sharingState.partner.status,
      windowStart: baseTimestamp,
    })),
    getSharingState: jest.fn(async () => sharingState),
    listPairingInvitations: jest.fn(),
    login: jest.fn(),
    logout: jest.fn(),
    me: jest.fn(),
    pauseSharing: jest.fn(),
    refresh: jest.fn(),
    register: jest.fn(),
    reverseGeocodeLocation: reverseGeocode,
    revokeSharing: jest.fn(),
    uploadLocationSample: jest.fn(),
  } as unknown as jest.Mocked<LocationApi>;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return {
    promise,
    reject,
    resolve,
  };
}

async function waitForExpect(assertion: () => void) {
  let lastError: unknown;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await act(async () => {
        await flush();
      });
    }
  }

  throw lastError;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}

function lastSnapshot(snapshots: HookSnapshot[]) {
  return snapshots[snapshots.length - 1];
}

function createSession({
  pairing,
  user,
}: {
  pairing: ActivePairingSummary | null;
  user: AuthSuccessResponse['user'];
}): AuthSuccessResponse {
  return {
    accessToken: 'access-token',
    pairing,
    refreshToken: 'refresh-token',
    session: {
      deviceId: 'ios-simulator-device',
      deviceLabel: 'iOS Simulator',
      id: 'session-id',
      platform: 'ios',
    },
    user,
  };
}

function createUser(email: string, id: string): AuthSuccessResponse['user'] {
  return {
    email,
    id,
  };
}

function createPairing(partner: AuthSuccessResponse['user']): ActivePairingSummary {
  return {
    createdAt: baseTimestamp,
    id: 'pairing-id',
    partner,
  };
}

function createSharingState({
  pairing,
  partnerStatus,
  partnerUser,
  selfStatus,
  selfUser,
}: {
  pairing: ActivePairingSummary;
  partnerStatus: SharingStatus;
  partnerUser: AuthSuccessResponse['user'];
  selfStatus: SharingStatus;
  selfUser: AuthSuccessResponse['user'];
}): SharingStateResponse {
  return {
    pairing,
    partner: {
      enabledAt: partnerStatus === 'enabled' ? baseTimestamp : null,
      pausedAt: partnerStatus === 'paused' ? laterTimestamp : null,
      revokedAt: partnerStatus === 'revoked' ? laterTimestamp : null,
      status: partnerStatus,
      updatedAt: laterTimestamp,
      user: partnerUser,
    },
    self: {
      enabledAt: selfStatus === 'enabled' ? baseTimestamp : null,
      pausedAt: selfStatus === 'paused' ? laterTimestamp : null,
      revokedAt: selfStatus === 'revoked' ? laterTimestamp : null,
      status: selfStatus,
      updatedAt: laterTimestamp,
      user: selfUser,
    },
  };
}

function createLocationPoint({
  capturedAt = baseTimestamp,
  id = 'location-id',
  latitude,
  longitude,
  source,
}: {
  capturedAt?: string;
  id?: string;
  latitude: number;
  longitude: number;
  source: LocationPointSummary['source'];
}): LocationPointSummary {
  return {
    accuracyMeters: 8,
    capturedAt,
    id,
    latitude,
    longitude,
    receivedAt: capturedAt,
    source,
  };
}

function createLatestLocationResponse({
  latestLocation,
  pairing,
  partnerUser,
}: {
  latestLocation: LocationPointSummary | null;
  pairing: ActivePairingSummary;
  partnerUser: AuthSuccessResponse['user'];
}): PartnerLatestLocationResponse {
  return {
    latestLocation,
    pairing,
    partner: partnerUser,
    serverTime: laterTimestamp,
    sharingStatus: 'enabled',
  };
}

function createAddress(formattedAddress: string): LocationReverseGeocodeResponse {
  return {
    adcode: null,
    building: null,
    city: null,
    country: 'China',
    district: null,
    formattedAddress,
    neighborhood: null,
    provider: 'amap',
    province: null,
    township: null,
  };
}
