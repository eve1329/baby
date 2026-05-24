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
import type {
  ActivePairingSummary,
  AuthSessionState,
  AuthSuccessResponse,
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

const baseTimestamp = '2026-05-24T00:00:00.000Z';
const laterTimestamp = '2026-05-24T12:00:00.000Z';
const emptyInvitations: PairingInvitationListResponse = {
  incoming: [],
  outgoing: [],
};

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
});

afterEach(() => {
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

  expect(await textByTestId(renderer, 'pairing-status-text')).toContain(
    'Current partner: partner@example.com',
  );
  expect(await textByTestId(renderer, 'self-sharing-status')).toContain('Off');
  expect(await textByTestId(renderer, 'partner-sharing-status')).toContain('Off');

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
