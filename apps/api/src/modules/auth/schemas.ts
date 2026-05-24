import { activePairingSchema } from '../pairing/schemas.js';

const emailPattern = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';
const authPlatformValues = ['ios', 'android'] as const;

export const authSessionStateSchema = {
  type: 'object',
  required: ['user', 'session', 'pairing'],
  properties: {
    user: {
      type: 'object',
      required: ['id', 'email'],
      properties: {
        id: { type: 'string', minLength: 1 },
        email: { type: 'string', pattern: emailPattern },
      },
    },
    session: {
      type: 'object',
      required: ['id', 'deviceId', 'platform', 'deviceLabel'],
      properties: {
        id: { type: 'string', minLength: 1 },
        deviceId: { type: 'string', minLength: 1 },
        platform: {
          type: 'string',
          enum: [...authPlatformValues],
        },
        deviceLabel: { type: 'string', minLength: 1, maxLength: 120 },
      },
    },
    pairing: {
      anyOf: [
        activePairingSchema,
        { type: 'null' },
      ],
    },
  },
} as const;

export const authSuccessResponseSchema = {
  type: 'object',
  required: ['user', 'session', 'pairing', 'accessToken', 'refreshToken'],
  properties: {
    ...authSessionStateSchema.properties,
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

export const authCredentialsRequestSchema = {
  type: 'object',
  required: ['email', 'password', 'deviceId', 'platform', 'deviceLabel'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', pattern: emailPattern },
    password: { type: 'string', minLength: 8, maxLength: 256 },
    deviceId: { type: 'string', minLength: 1, maxLength: 200 },
    platform: {
      type: 'string',
      enum: [...authPlatformValues],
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
