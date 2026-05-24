import type { ActivePairingSummary, PairingUserSummary } from './pairing.js';
import { activePairingSchema, pairingUserSchema } from './pairing.js';

export const SHARING_STATUS_VALUES = [
  'disabled',
  'enabled',
  'paused',
  'revoked',
] as const;

export type SharingStatus = (typeof SHARING_STATUS_VALUES)[number];

export type SharingActorState = {
  user: PairingUserSummary;
  status: SharingStatus;
  enabledAt: string | null;
  pausedAt: string | null;
  revokedAt: string | null;
  updatedAt: string;
};

export type SharingStateResponse = {
  pairing: ActivePairingSummary;
  self: SharingActorState;
  partner: SharingActorState;
};

const dateTimeSchema = {
  type: 'string',
  format: 'date-time',
} as const;

const nullableDateTimeSchema = {
  anyOf: [
    dateTimeSchema,
    { type: 'null' },
  ],
} as const;

export const sharingActorStateSchema = {
  type: 'object',
  required: [
    'user',
    'status',
    'enabledAt',
    'pausedAt',
    'revokedAt',
    'updatedAt',
  ],
  properties: {
    user: pairingUserSchema,
    status: {
      type: 'string',
      enum: [...SHARING_STATUS_VALUES],
    },
    enabledAt: nullableDateTimeSchema,
    pausedAt: nullableDateTimeSchema,
    revokedAt: nullableDateTimeSchema,
    updatedAt: dateTimeSchema,
  },
} as const;

export const sharingStateResponseSchema = {
  type: 'object',
  required: ['pairing', 'self', 'partner'],
  properties: {
    pairing: activePairingSchema,
    self: sharingActorStateSchema,
    partner: sharingActorStateSchema,
  },
} as const;
