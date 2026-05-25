import type { ActivePairingSummary, PairingUserSummary } from './pairing.js';
import { activePairingSchema, pairingUserSchema } from './pairing.js';
import type { SharingStateResponse, SharingStatus } from './sharing.js';
import { SHARING_STATUS_VALUES } from './sharing.js';

export const LOCATION_SOURCE_VALUES = ['device', 'debug'] as const;

export type LocationSource = (typeof LOCATION_SOURCE_VALUES)[number];

export type LocationPointSummary = {
  id: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  source: LocationSource;
  capturedAt: string;
  receivedAt: string;
};

export type UploadLocationSampleRequest = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  capturedAt?: string;
  source?: LocationSource;
};

export type UploadLocationSampleResponse = {
  location: LocationPointSummary;
};

export type PartnerLatestLocationResponse = {
  pairing: ActivePairingSummary;
  partner: PairingUserSummary;
  sharingStatus: SharingStatus;
  latestLocation: LocationPointSummary | null;
  serverTime: string;
};

export type PartnerLocationHistoryResponse = {
  pairing: ActivePairingSummary;
  partner: PairingUserSummary;
  sharingStatus: SharingStatus;
  history: LocationPointSummary[];
  windowStart: string;
  serverTime: string;
};

export type PartnerLocationUpdatedEvent = {
  type: 'partner-location-updated';
  pairingId: string;
  partner: PairingUserSummary;
  location: LocationPointSummary;
};

export type SharingStateUpdatedEvent = {
  type: 'sharing-state-updated';
  sharingState: SharingStateResponse;
};

export type LocationStreamEvent =
  | PartnerLocationUpdatedEvent
  | SharingStateUpdatedEvent;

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

const locationNumberSchema = {
  type: 'number',
} as const;

const nullableLocationNumberSchema = {
  anyOf: [
    locationNumberSchema,
    { type: 'null' },
  ],
} as const;

export const locationPointSummarySchema = {
  type: 'object',
  required: [
    'id',
    'latitude',
    'longitude',
    'accuracyMeters',
    'source',
    'capturedAt',
    'receivedAt',
  ],
  properties: {
    id: idSchema,
    latitude: {
      type: 'number',
      minimum: -90,
      maximum: 90,
    },
    longitude: {
      type: 'number',
      minimum: -180,
      maximum: 180,
    },
    accuracyMeters: nullableLocationNumberSchema,
    source: {
      type: 'string',
      enum: [...LOCATION_SOURCE_VALUES],
    },
    capturedAt: dateTimeSchema,
    receivedAt: dateTimeSchema,
  },
} as const;

export const uploadLocationSampleRequestSchema = {
  type: 'object',
  required: ['latitude', 'longitude'],
  additionalProperties: false,
  properties: {
    latitude: {
      type: 'number',
      minimum: -90,
      maximum: 90,
    },
    longitude: {
      type: 'number',
      minimum: -180,
      maximum: 180,
    },
    accuracyMeters: nullableLocationNumberSchema,
    capturedAt: dateTimeSchema,
    source: {
      type: 'string',
      enum: [...LOCATION_SOURCE_VALUES],
    },
  },
} as const;

export const uploadLocationSampleResponseSchema = {
  type: 'object',
  required: ['location'],
  properties: {
    location: locationPointSummarySchema,
  },
} as const;

export const latestPartnerLocationResponseSchema = {
  type: 'object',
  required: ['pairing', 'partner', 'sharingStatus', 'latestLocation', 'serverTime'],
  properties: {
    pairing: activePairingSchema,
    partner: pairingUserSchema,
    sharingStatus: {
      type: 'string',
      enum: [...SHARING_STATUS_VALUES],
    },
    latestLocation: {
      anyOf: [
        locationPointSummarySchema,
        { type: 'null' },
      ],
    },
    serverTime: dateTimeSchema,
  },
} as const;

export const partnerLocationHistoryResponseSchema = {
  type: 'object',
  required: [
    'pairing',
    'partner',
    'sharingStatus',
    'history',
    'windowStart',
    'serverTime',
  ],
  properties: {
    pairing: activePairingSchema,
    partner: pairingUserSchema,
    sharingStatus: {
      type: 'string',
      enum: [...SHARING_STATUS_VALUES],
    },
    history: {
      type: 'array',
      items: locationPointSummarySchema,
    },
    windowStart: dateTimeSchema,
    serverTime: dateTimeSchema,
  },
} as const;

export const nullableCapturedAtSchema = nullableDateTimeSchema;
