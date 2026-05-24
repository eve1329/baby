export const PAIRING_INVITATION_STATUS_VALUES = [
  'pending',
  'accepted',
  'declined',
  'expired',
  'invalidated',
] as const;

export type PairingInvitationStatus =
  (typeof PAIRING_INVITATION_STATUS_VALUES)[number];

export type PairingUserSummary = {
  id: string;
  email: string;
};

export type ActivePairingSummary = {
  id: string;
  partner: PairingUserSummary;
  createdAt: string;
};

export type PairingInvitationSummary = {
  id: string;
  inviter: PairingUserSummary;
  invitee: PairingUserSummary;
  status: PairingInvitationStatus;
  expiresAt: string;
  createdAt: string;
  respondedAt: string | null;
};

export type PairingInvitationListResponse = {
  incoming: PairingInvitationSummary[];
  outgoing: PairingInvitationSummary[];
};

export type PairingActiveResponse = {
  pairing: ActivePairingSummary | null;
};

export type CreatePairingInvitationRequest = {
  inviteeEmail: string;
};

export type PairingInvitationResponse = {
  invitation: PairingInvitationSummary;
};

export type CreatePairingInvitationResponse = {
  invitation: PairingInvitationSummary;
};

export type AcceptPairingInvitationResponse = {
  pairing: ActivePairingSummary;
  invitation: PairingInvitationSummary;
};

const emailPattern = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';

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
      enum: [...PAIRING_INVITATION_STATUS_VALUES],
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

export const pairingInvitationResponseSchema =
  createPairingInvitationResponseSchema;

export const acceptPairingInvitationResponseSchema = {
  type: 'object',
  required: ['pairing', 'invitation'],
  properties: {
    pairing: activePairingSchema,
    invitation: pairingInvitationSchema,
  },
} as const;
