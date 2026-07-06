/**
 * @format
 */

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import App from '../App';
import { createAuthApi } from '../src/auth/api';
import { getDeviceMetadata } from '../src/auth/device';
import {
  clearStoredSession,
  loadStoredSession,
  saveStoredSession,
} from '../src/auth/storage';
import { useLocationSharing } from '../src/location/useLocationSharing';
import type {
  ActivePairingSummary,
  AuthSessionState,
  AuthSuccessResponse,
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  LocationReverseGeocodeResponse,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  PairingInvitationListResponse,
  PairingInvitationSummary,
  SharingStateResponse,
  SharingStatus,
} from '../src/auth/types';

jest.mock('../src/auth/api', () => ({
  createAuthApi: jest.fn(),
}));

jest.mock('../src/auth/device', () => ({
  getDeviceMetadata: jest.fn(),
}));

jest.mock('../src/auth/storage', () => ({
  clearStoredSession: jest.fn(),
  loadStoredSession: jest.fn(),
  saveStoredSession: jest.fn(),
}));

jest.mock('../src/location/useLocationSharing', () => ({
  useLocationSharing: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => {
  return {
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    useSafeAreaInsets: () => ({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    }),
  };
});

const mockedCreateAuthApi = jest.mocked(createAuthApi);
const mockedGetDeviceMetadata = jest.mocked(getDeviceMetadata);
const mockedClearStoredSession = jest.mocked(clearStoredSession);
const mockedLoadStoredSession = jest.mocked(loadStoredSession);
const mockedSaveStoredSession = jest.mocked(saveStoredSession);
const mockedUseLocationSharing = jest.mocked(useLocationSharing);

const baseTimestamp = '2026-05-24T00:00:00.000Z';
const laterTimestamp = '2026-05-24T12:00:00.000Z';
const emptyInvitations: PairingInvitationListResponse = {
  incoming: [],
  outgoing: [],
};
const mountedRenderers: ReactTestRenderer.ReactTestRenderer[] = [];

function createLocationSharingState(
  overrides: Partial<ReturnType<typeof useLocationSharing>> = {},
): ReturnType<typeof useLocationSharing> {
  return {
    clearLocationNotice: jest.fn(),
    injectDebugLocation: jest.fn(async () => undefined),
    isLoadingHistory: false,
    isLoadingLatest: false,
    isStreamConnected: true,
    lastUploadedSelfLocation: null,
    latestLocation: null,
    latestLocationAddress: null,
    locationError: null,
    locationHistory: null,
    locationPlaces: [],
    locationMessage: null,
    pendingUploadCount: 0,
    refreshLocationState: jest.fn(async () => undefined),
    reminderEvents: [],
    streamStatusText: 'Live sync connected',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockedGetDeviceMetadata.mockReturnValue({
    deviceId: 'ios-simulator-device',
    deviceLabel: 'iOS Simulator',
    platform: 'ios',
  });
  mockedLoadStoredSession.mockResolvedValue(null);
  mockedSaveStoredSession.mockResolvedValue(undefined);
  mockedClearStoredSession.mockResolvedValue(undefined);
  mockedUseLocationSharing.mockReturnValue(createLocationSharingState());
});

afterEach(async () => {
  while (mountedRenderers.length > 0) {
    const renderer = mountedRenderers.pop();

    if (!renderer) {
      continue;
    }

    await act(async () => {
      renderer.unmount();
      await flush();
    });
  }

  mockedCreateAuthApi.mockReset();
});

test('renders the authentication form when no stored session exists', async () => {
  const controller = buildApiController({
    session: createSession({ pairing: null, user: createUser('self@example.com', 'user-self') }),
  });

  const renderer = await renderApp(controller.api);

  expect(await hasTestId(renderer, 'auth-submit-button')).toBe(true);
  expect(await textByTestId(renderer, 'register-mode-button')).toContain('Register');
});

test('sends a pairing invitation and shows it in the outgoing list', async () => {
  const session = createSession({
    pairing: null,
    user: createUser('self@example.com', 'user-self'),
  });
  const outgoingInvitation = createInvitation({
    id: 'outgoing-1',
    inviter: session.user,
    invitee: createUser('partner@example.com', 'user-partner'),
  });
  const controller = buildApiController({ session });

  mockedLoadStoredSession.mockResolvedValue(session);
  controller.api.createPairingInvitation.mockImplementation(async () => {
    controller.setInvitations({
      incoming: [],
      outgoing: [outgoingInvitation],
    });

    return {
      invitation: outgoingInvitation,
    };
  });

  const renderer = await renderApp(controller.api);

  await changeText(renderer, 'invitee-email-input', 'partner@example.com');
  await press(renderer, 'send-invitation-button');

  expect(await textByTestId(renderer, 'protected-message')).toContain('Invitation sent');
  expect(await textByTestId(renderer, 'outgoing-invitations-list')).toContain(
    'Waiting for partner@example.com.',
  );
});

test('accepts an incoming invitation and lands in the paired but unshared state', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({
    pairing: null,
    user: selfUser,
  });
  const incomingInvitation = createInvitation({
    id: 'incoming-1',
    inviter: partnerUser,
    invitee: selfUser,
  });
  const disabledSharingState = createSharingState({
    pairing,
    partnerStatus: 'disabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const controller = buildApiController({
    invitations: {
      incoming: [incomingInvitation],
      outgoing: [],
    },
    session,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  controller.api.acceptPairingInvitation.mockImplementation(async () => {
    controller.setPairing(pairing);
    controller.setInvitations(emptyInvitations);
    controller.setSharing(disabledSharingState);

    return {
      invitation: incomingInvitation,
      pairing,
    };
  });

  const renderer = await renderApp(controller.api);

  expect(await textByTestId(renderer, 'incoming-invitations-list')).toContain(
    'partner@example.com invited you.',
  );

  await press(renderer, 'accept-invitation-incoming-1');

  expect(await hasTestId(renderer, 'map-home-surface')).toBe(true);
  expect(await textByTestId(renderer, 'home-map-title')).toContain('Where');
  expect(await textByTestId(renderer, 'home-sharing-summary')).toContain('You: Off');
  expect(await textByTestId(renderer, 'home-sharing-summary')).toContain('Partner: Off');

  await press(renderer, 'protected-tab-latest');
  expect(await textByTestId(renderer, 'latest-visibility-text')).toContain(
    'has not enabled sharing yet',
  );

  await press(renderer, 'protected-tab-history');
  expect(await textByTestId(renderer, 'history-visibility-text')).toContain(
    'has not enabled sharing yet',
  );
});

test('enabling, pausing, and revoking sharing only changes self state and keeps pairing intact', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const disabledSharingState = createSharingState({
    pairing,
    partnerStatus: 'disabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const enabledSharingState = createSharingState({
    pairing,
    partnerStatus: 'disabled',
    partnerUser,
    selfStatus: 'enabled',
    selfUser,
  });
  const pausedSharingState = createSharingState({
    pairing,
    partnerStatus: 'disabled',
    partnerUser,
    selfStatus: 'paused',
    selfUser,
  });
  const revokedSharingState = createSharingState({
    pairing,
    partnerStatus: 'disabled',
    partnerUser,
    selfStatus: 'revoked',
    selfUser,
  });
  const controller = buildApiController({
    session,
    sharingState: disabledSharingState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  controller.api.enableSharing.mockImplementation(async () => {
    controller.setSharing(enabledSharingState);
    return enabledSharingState;
  });
  controller.api.pauseSharing.mockImplementation(async () => {
    controller.setSharing(pausedSharingState);
    return pausedSharingState;
  });
  controller.api.revokeSharing.mockImplementation(async () => {
    controller.setSharing(revokedSharingState);
    return revokedSharingState;
  });

  const renderer = await renderApp(controller.api);

  await press(renderer, 'protected-tab-sharing');
  await press(renderer, 'enable-sharing-button');

  expect(await textByTestId(renderer, 'self-sharing-status')).toContain('On');
  expect(await textByTestId(renderer, 'partner-sharing-status')).toContain('Off');

  await press(renderer, 'protected-tab-latest');
  expect(await textByTestId(renderer, 'latest-visibility-text')).toContain(
    'has not enabled sharing yet',
  );

  await press(renderer, 'protected-tab-sharing');
  await press(renderer, 'pause-sharing-button');
  expect(await textByTestId(renderer, 'sharing-cta-text')).toContain('Sharing is paused');

  await press(renderer, 'revoke-sharing-button');
  await press(renderer, 'protected-tab-home');

  expect(await textByTestId(renderer, 'self-sharing-status')).toContain('Revoked');
  expect(await textByTestId(renderer, 'pairing-status-text')).toContain(
    'Current partner: partner@example.com',
  );

  await press(renderer, 'protected-check-button');
  expect(await textByTestId(renderer, 'self-sharing-status')).toContain('Revoked');
});

test('partner pause and revoke states immediately tighten latest visibility after refresh', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const partnerEnabledState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const partnerPausedState = createSharingState({
    pairing,
    partnerStatus: 'paused',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const partnerRevokedState = createSharingState({
    pairing,
    partnerStatus: 'revoked',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const controller = buildApiController({
    session,
    sharingState: partnerEnabledState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);

  const renderer = await renderApp(controller.api);

  await press(renderer, 'protected-tab-latest');
  expect(await textByTestId(renderer, 'latest-visibility-text')).toContain(
    'will appear here once data is uploaded',
  );

  controller.setSharing(partnerPausedState);
  await press(renderer, 'protected-check-button');
  expect(await textByTestId(renderer, 'latest-visibility-text')).toContain(
    'paused sharing',
  );

  controller.setSharing(partnerRevokedState);
  await press(renderer, 'protected-check-button');
  expect(await textByTestId(renderer, 'latest-visibility-text')).toContain(
    'revoked sharing',
  );
});

test('renders the latest shared location with freshness and timestamps when the partner is sharing', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const partnerEnabledState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'disabled',
    selfUser,
  });
  const latestPoint = createLocationPoint({
    capturedAt: laterTimestamp,
    id: 'latest-location',
    latitude: 39.9042,
    longitude: 116.4074,
    source: 'debug',
  });
  const controller = buildApiController({
    session,
    sharingState: partnerEnabledState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  mockedUseLocationSharing.mockImplementation(() =>
    createLocationSharingState({
      latestLocation: createLatestLocationResponse({
        latestLocation: latestPoint,
        pairing,
        partnerUser,
      }),
    }),
  );

  const renderer = await renderApp(controller.api);

  await press(renderer, 'protected-tab-latest');

  expect(await textByTestId(renderer, 'latest-location-coordinates')).toContain(
    '39.90420, 116.40740',
  );
  expect(await textByTestId(renderer, 'latest-location-updated-at')).toContain(
    'Last updated',
  );
});

test('shows the resolved AMap address in the map-first home summary and latest tab', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'enabled',
    selfUser,
  });
  const latestPoint = createLocationPoint({
    capturedAt: laterTimestamp,
    id: 'latest-location',
    latitude: 39.9042,
    longitude: 116.4074,
    source: 'debug',
  });
  const resolvedAddress: LocationReverseGeocodeResponse = {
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
  };
  const controller = buildApiController({
    session,
    sharingState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  mockedUseLocationSharing.mockImplementation(() =>
    createLocationSharingState({
      latestLocation: createLatestLocationResponse({
        latestLocation: latestPoint,
        pairing,
        partnerUser,
      }),
      latestLocationAddress: resolvedAddress,
    }),
  );

  const renderer = await renderApp(controller.api);

  expect(await textByTestId(renderer, 'home-address-text')).toContain('上海市黄浦区外滩');

  await press(renderer, 'protected-tab-latest');
  expect(await textByTestId(renderer, 'latest-location-address')).toContain('上海市黄浦区外滩');
});

test('keeps the existing location copy when no resolved address is available', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'enabled',
    selfUser,
  });
  const controller = buildApiController({
    session,
    sharingState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  mockedUseLocationSharing.mockImplementation(() =>
    createLocationSharingState({
      latestLocation: createLatestLocationResponse({
        latestLocation: createLocationPoint({
          capturedAt: laterTimestamp,
          id: 'latest-location',
          latitude: 39.9042,
          longitude: 116.4074,
          source: 'debug',
        }),
        pairing,
        partnerUser,
      }),
      latestLocationAddress: null,
    }),
  );

  const renderer = await renderApp(controller.api);

  expect(await hasTestId(renderer, 'home-address-text')).toBe(false);
  expect(await textByTestId(renderer, 'home-freshness-text')).toContain('Last update');
});

test('shows a map-first home summary with freshness, places, reminders, and location copy', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const sharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'enabled',
    selfUser,
  });
  const latestPoint = createLocationPoint({
    capturedAt: laterTimestamp,
    id: 'latest-location',
    latitude: 39.9042,
    longitude: 116.4074,
    source: 'debug',
  });
  const controller = buildApiController({
    session,
    sharingState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  mockedUseLocationSharing.mockImplementation(() =>
    createLocationSharingState({
      latestLocation: createLatestLocationResponse({
        latestLocation: latestPoint,
        pairing,
        partnerUser,
      }),
      locationPlaces: [
        createLocationPlace({
          label: 'Home',
          kind: 'home',
        }),
        createLocationPlace({
          id: 'place-common',
          kind: 'common',
          label: 'Cafe',
        }),
      ],
      reminderEvents: [
        createReminderEvent({
          kind: 'arrival',
          placeId: 'place-home',
          userId: partnerUser.id,
        }),
      ],
    }),
  );

  const renderer = await renderApp(controller.api);

  expect(await hasTestId(renderer, 'map-home-surface')).toBe(true);
  expect(await textByTestId(renderer, 'home-map-title')).toContain('Where');
  expect(await textByTestId(renderer, 'home-freshness-text')).toContain('Last update');
  expect(await textByTestId(renderer, 'home-sharing-summary')).toContain('You: On');
  expect(await textByTestId(renderer, 'home-reminder-summary')).toContain('arrival');
  expect(await textByTestId(renderer, 'home-place-summary')).toContain('2 saved places');
  expect(await textByTestId(renderer, 'location-permission-copy')).toContain('location');
});

test('accepts debug location injection input and shows an empty history state when no records exist yet', async () => {
  const selfUser = createUser('self@example.com', 'user-self');
  const partnerUser = createUser('partner@example.com', 'user-partner');
  const pairing = createPairing(partnerUser);
  const session = createSession({ pairing, user: selfUser });
  const enabledSharingState = createSharingState({
    pairing,
    partnerStatus: 'enabled',
    partnerUser,
    selfStatus: 'enabled',
    selfUser,
  });
  const injectDebugLocation = jest.fn(async () => undefined);
  const controller = buildApiController({
    session,
    sharingState: enabledSharingState,
  });

  mockedLoadStoredSession.mockResolvedValue(session);
  mockedUseLocationSharing.mockImplementation(() =>
    createLocationSharingState({
      injectDebugLocation,
      locationHistory: createLocationHistoryResponse({
        history: [],
        pairing,
        partnerUser,
        sharingStatus: 'enabled',
      }),
      pendingUploadCount: 2,
    }),
  );

  const renderer = await renderApp(controller.api);

  await press(renderer, 'protected-tab-sharing');
  expect(await textByTestId(renderer, 'pending-upload-text')).toContain('2');

  await changeText(renderer, 'debug-latitude-input', '31.2304');
  await changeText(renderer, 'debug-longitude-input', '121.4737');
  await changeText(renderer, 'debug-accuracy-input', '6');
  await press(renderer, 'inject-debug-location-button');

  expect(injectDebugLocation).toHaveBeenCalledWith(31.2304, 121.4737, 6);

  await press(renderer, 'protected-tab-history');
  expect(await textByTestId(renderer, 'history-empty-state')).toContain(
    'No shared history in the last 7 days yet.',
  );
});

function buildApiController({
  invitations = emptyInvitations,
  session,
  sharingState = null,
}: {
  invitations?: PairingInvitationListResponse;
  session: AuthSuccessResponse;
  sharingState?: SharingStateResponse | null;
}) {
  let currentInvitations = invitations;
  let currentSession = session;
  let currentSharingState = sharingState;

  const rawApi = {
    acceptPairingInvitation: jest.fn(),
    createPairingInvitation: jest.fn(),
    enableSharing: jest.fn(),
    getActivePairing: jest.fn(async () => ({ pairing: currentSession.pairing })),
    getPairingInvitation: jest.fn(),
    getSharingState: jest.fn(async () => {
      if (!currentSession.pairing || !currentSharingState) {
        throw new Error('Complete pairing before managing sharing.');
      }

      return currentSharingState;
    }),
    listPairingInvitations: jest.fn(async () => currentInvitations),
    login: jest.fn(async () => currentSession),
    logout: jest.fn(async () => undefined),
    me: jest.fn(async () => toSessionState(currentSession)),
    pauseSharing: jest.fn(),
    refresh: jest.fn(async () => currentSession),
    register: jest.fn(async () => currentSession),
    reverseGeocodeLocation: jest.fn(),
    revokeSharing: jest.fn(),
  };

  return {
    api: rawApi as typeof rawApi & ReturnType<typeof createAuthApi>,
    setInvitations(nextInvitations: PairingInvitationListResponse) {
      currentInvitations = nextInvitations;
    },
    setPairing(nextPairing: ActivePairingSummary) {
      currentSession = {
        ...currentSession,
        pairing: nextPairing,
      };
    },
    setSharing(nextSharingState: SharingStateResponse) {
      currentSharingState = nextSharingState;
      currentSession = {
        ...currentSession,
        pairing: nextSharingState.pairing,
      };
    },
  };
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

function createLocationPlace(
  overrides: Partial<LocationPlaceSummary> = {},
): LocationPlaceSummary {
  return {
    arrivalReminderEnabled: true,
    createdAt: baseTimestamp,
    departureReminderEnabled: true,
    id: 'place-home',
    isActive: true,
    kind: 'home',
    label: 'Home',
    latitude: 31.2304,
    longitude: 121.4737,
    pairingId: 'pairing-id',
    radiusMeters: 150,
    updatedAt: laterTimestamp,
    ...overrides,
  };
}

function createReminderEvent(
  overrides: Partial<LocationReminderEventSummary> = {},
): LocationReminderEventSummary {
  return {
    capturedAt: laterTimestamp,
    id: 'reminder-event-1',
    kind: 'arrival',
    pairingId: 'pairing-id',
    placeId: 'place-home',
    triggeredAt: laterTimestamp,
    userId: 'user-partner',
    ...overrides,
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

function createLocationHistoryResponse({
  history,
  pairing,
  partnerUser,
  sharingStatus,
}: {
  history: LocationPointSummary[];
  pairing: ActivePairingSummary;
  partnerUser: AuthSuccessResponse['user'];
  sharingStatus: SharingStatus;
}): PartnerLocationHistoryResponse {
  return {
    history,
    pairing,
    partner: partnerUser,
    serverTime: laterTimestamp,
    sharingStatus,
    windowStart: baseTimestamp,
  };
}

function createInvitation({
  id,
  invitee,
  inviter,
}: {
  id: string;
  invitee: AuthSuccessResponse['user'];
  inviter: AuthSuccessResponse['user'];
}): PairingInvitationSummary {
  return {
    createdAt: baseTimestamp,
    expiresAt: laterTimestamp,
    id,
    invitee,
    inviter,
    respondedAt: null,
    status: 'pending',
  };
}

function createUser(email: string, id: string): AuthSuccessResponse['user'] {
  return {
    email,
    id,
  };
}

function toSessionState(session: AuthSuccessResponse): AuthSessionState {
  return {
    pairing: session.pairing,
    session: session.session,
    user: session.user,
  };
}

async function renderApp(api: ReturnType<typeof buildApiController>['api']) {
  mockedCreateAuthApi.mockReturnValue(api);

  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<App />);
    await flush();
  });
  await flushRenderer();
  mountedRenderers.push(renderer);

  return renderer;
}

async function press(
  renderer: ReactTestRenderer.ReactTestRenderer,
  testID: string,
) {
  const element = await findByTestId(renderer, testID);

  if (!element) {
    throw new Error(`No pressable found with testID ${testID}`);
  }

  await act(async () => {
    element.props.onPress();
    await flush();
  });
  await flushRenderer();
}

async function changeText(
  renderer: ReactTestRenderer.ReactTestRenderer,
  testID: string,
  value: string,
) {
  const element = await findByTestId(renderer, testID);

  if (!element) {
    throw new Error(`No input found with testID ${testID}`);
  }

  await act(async () => {
    element.props.onChangeText(value);
    await flush();
  });
  await flushRenderer();
}

async function hasTestId(
  renderer: ReactTestRenderer.ReactTestRenderer,
  testID: string,
) {
  const element = await findByTestId(renderer, testID, 10, false);
  return Boolean(element);
}

async function textByTestId(
  renderer: ReactTestRenderer.ReactTestRenderer,
  testID: string,
) {
  const element = await findByTestId(renderer, testID);
  return extractText(element);
}

async function findByTestId(
  renderer: ReactTestRenderer.ReactTestRenderer,
  testID: string,
  attempts = 10,
  shouldThrow = true,
): Promise<ReactTestRenderer.ReactTestInstance | null> {
  for (let index = 0; index < attempts; index += 1) {
    const match = renderer.root.findAllByProps({ testID })[0];

    if (match) {
      return match;
    }

    await flushRenderer();
  }

  if (!shouldThrow) {
    return null;
  }

  throw new Error(`No instance found with testID ${testID}`);
}

async function flushRenderer() {
  await act(async () => {
    await flush();
  });
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setTimeout(() => {
      resolve();
    }, 0);
  });
}

function extractText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.map(extractText).join('');
  }

  if (value && typeof value === 'object' && 'props' in value) {
    return extractText((value as { props: { children?: unknown } }).props.children);
  }

  return '';
}
