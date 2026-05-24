import type { ActivePairingSummary } from './pairing.js';
import { activePairingSchema } from './pairing.js';

export const AUTH_PLATFORM_VALUES = ['ios', 'android'] as const;
export const EMAIL_PATTERN = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';

export type AuthPlatform = (typeof AUTH_PLATFORM_VALUES)[number];

export type AuthenticatedUser = {
  id: string;
  email: string;
};

export type AuthenticatedSession = {
  id: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};

export type PairingSummary = ActivePairingSummary | null;

export type AuthSessionState = {
  user: AuthenticatedUser;
  session: AuthenticatedSession;
  pairing: PairingSummary;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type AuthSuccessResponse = AuthSessionState & AuthTokens;

export type AuthErrorResponse = {
  message: string;
};

export const authUserSchema = {
  type: 'object',
  required: ['id', 'email'],
  properties: {
    id: { type: 'string', minLength: 1 },
    email: { type: 'string', pattern: EMAIL_PATTERN },
  },
} as const;

export const authSessionSchema = {
  type: 'object',
  required: ['id', 'deviceId', 'platform', 'deviceLabel'],
  properties: {
    id: { type: 'string', minLength: 1 },
    deviceId: { type: 'string', minLength: 1 },
    platform: {
      type: 'string',
      enum: [...AUTH_PLATFORM_VALUES],
    },
    deviceLabel: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const;

export const authSessionStateSchema = {
  type: 'object',
  required: ['user', 'session', 'pairing'],
  properties: {
    user: authUserSchema,
    session: authSessionSchema,
    pairing: {
      anyOf: [
        activePairingSchema,
        { type: 'null' },
      ],
    },
  },
} as const;

export const authTokensSchema = {
  type: 'object',
  required: ['accessToken', 'refreshToken'],
  properties: {
    accessToken: { type: 'string', minLength: 1 },
    refreshToken: { type: 'string', minLength: 1 },
  },
} as const;

export const authSuccessResponseSchema = {
  type: 'object',
  required: [
    'user',
    'session',
    'pairing',
    'accessToken',
    'refreshToken',
  ],
  properties: {
    user: authUserSchema,
    session: authSessionSchema,
    pairing: {
      anyOf: [
        activePairingSchema,
        { type: 'null' },
      ],
    },
    accessToken: { type: 'string', minLength: 1 },
    refreshToken: { type: 'string', minLength: 1 },
  },
} as const;

export const authErrorResponseSchema = {
  type: 'object',
  required: ['message'],
  properties: {
    message: { type: 'string', minLength: 1 },
  },
} as const;

export type AuthCredentialsRequest = {
  email: string;
  password: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};

export type RefreshSessionRequest = {
  refreshToken: string;
};

export const authCredentialsRequestSchema = {
  type: 'object',
  required: ['email', 'password', 'deviceId', 'platform', 'deviceLabel'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', pattern: EMAIL_PATTERN },
    password: { type: 'string', minLength: 8, maxLength: 256 },
    deviceId: { type: 'string', minLength: 1, maxLength: 200 },
    platform: {
      type: 'string',
      enum: [...AUTH_PLATFORM_VALUES],
    },
    deviceLabel: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const;

export const refreshSessionRequestSchema = {
  type: 'object',
  required: ['refreshToken'],
  additionalProperties: false,
  properties: {
    refreshToken: { type: 'string', minLength: 1 },
  },
} as const;
