const emailPattern = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';

const pairingInvitationStatuses = [
  'pending',
  'accepted',
  'declined',
  'expired',
  'invalidated',
] as const;

const sharingStatuses = [
  'disabled',
  'enabled',
  'paused',
  'revoked',
] as const;

const idSchema = {
  type: 'string',
  minLength: 1,
} as const;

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

export const pairingUserSchema = {
  type: 'object',
  required: ['id', 'email'],
  properties: {
    id: idSchema,
    email: {
      type: 'string',
      pattern: emailPattern,
    },
  },
} as const;

export const activePairingSchema = {
  type: 'object',
  required: ['id', 'partner', 'createdAt'],
  properties: {
    id: idSchema,
    partner: pairingUserSchema,
    createdAt: dateTimeSchema,
  },
} as const;

export const pairingInvitationSchema = {
  type: 'object',
  required: [
    'id',
    'inviter',
    'invitee',
    'status',
    'expiresAt',
    'createdAt',
    'respondedAt',
  ],
  properties: {
    id: idSchema,
    inviter: pairingUserSchema,
    invitee: pairingUserSchema,
    status: {
      type: 'string',
      enum: [...pairingInvitationStatuses],
    },
    expiresAt: dateTimeSchema,
    createdAt: dateTimeSchema,
    respondedAt: nullableDateTimeSchema,
  },
} as const;

export const pairingInvitationListResponseSchema = {
  type: 'object',
  required: ['incoming', 'outgoing'],
  properties: {
    incoming: {
      type: 'array',
      items: pairingInvitationSchema,
    },
    outgoing: {
      type: 'array',
      items: pairingInvitationSchema,
    },
  },
} as const;

export const pairingInvitationResponseSchema = {
  type: 'object',
  required: ['invitation'],
  properties: {
    invitation: pairingInvitationSchema,
  },
} as const;

export const pairingActiveResponseSchema = {
  type: 'object',
  required: ['pairing'],
  properties: {
    pairing: {
      anyOf: [
        activePairingSchema,
        { type: 'null' },
      ],
    },
  },
} as const;

export const createPairingInvitationRequestSchema = {
  type: 'object',
  required: ['inviteeEmail'],
  additionalProperties: false,
  properties: {
    inviteeEmail: {
      type: 'string',
      pattern: emailPattern,
    },
  },
} as const;

export const createPairingInvitationResponseSchema = {
  type: 'object',
  required: ['invitation'],
  properties: {
    invitation: pairingInvitationSchema,
  },
} as const;

export const acceptPairingInvitationResponseSchema = {
  type: 'object',
  required: ['pairing', 'invitation'],
  properties: {
    pairing: activePairingSchema,
    invitation: pairingInvitationSchema,
  },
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
      enum: [...sharingStatuses],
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
