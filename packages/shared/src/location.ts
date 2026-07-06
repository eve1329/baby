import type { ActivePairingSummary, PairingUserSummary } from './pairing.js';
import { activePairingSchema, pairingUserSchema } from './pairing.js';
import type { SharingStateResponse, SharingStatus } from './sharing.js';
import { SHARING_STATUS_VALUES } from './sharing.js';

export const LOCATION_SOURCE_VALUES = ['device', 'debug'] as const;
export const LOCATION_PLACE_KIND_VALUES = ['home', 'common'] as const;
export const LOCATION_REMINDER_EVENT_KIND_VALUES = [
  'arrival',
  'departure',
] as const;

export type LocationSource = (typeof LOCATION_SOURCE_VALUES)[number];
export type LocationPlaceKind = (typeof LOCATION_PLACE_KIND_VALUES)[number];
export type LocationReminderEventKind =
  (typeof LOCATION_REMINDER_EVENT_KIND_VALUES)[number];

export type LocationPointSummary = {
  id: string;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  source: LocationSource;
  capturedAt: string;
  receivedAt: string;
};

export type LocationPlaceSummary = {
  id: string;
  pairingId: string;
  label: string;
  kind: LocationPlaceKind;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  arrivalReminderEnabled: boolean;
  departureReminderEnabled: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LocationReminderEventSummary = {
  id: string;
  placeId: string;
  pairingId: string;
  userId: string;
  kind: LocationReminderEventKind;
  triggeredAt: string;
  capturedAt: string;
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

export type LocationReverseGeocodeResponse = {
  provider: 'amap';
  formattedAddress: string;
  country: string | null;
  province: string | null;
  city: string | null;
  district: string | null;
  township: string | null;
  adcode: string | null;
  neighborhood: string | null;
  building: string | null;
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

export type LocationReminderTriggeredEvent = {
  type: 'location-reminder-triggered';
  place: LocationPlaceSummary;
  event: LocationReminderEventSummary;
};

export type LocationStreamEvent =
  | PartnerLocationUpdatedEvent
  | SharingStateUpdatedEvent
  | LocationReminderTriggeredEvent;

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

const booleanSchema = {
  type: 'boolean',
} as const;

const positiveIntegerSchema = {
  type: 'integer',
  minimum: 1,
} as const;

const nullableLocationNumberSchema = {
  anyOf: [
    locationNumberSchema,
    { type: 'null' },
  ],
} as const;

const nullableStringSchema = {
  anyOf: [
    { type: 'string' },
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

export const locationPlaceSummarySchema = {
  type: 'object',
  required: [
    'id',
    'pairingId',
    'label',
    'kind',
    'latitude',
    'longitude',
    'radiusMeters',
    'arrivalReminderEnabled',
    'departureReminderEnabled',
    'isActive',
    'createdAt',
    'updatedAt',
  ],
  properties: {
    id: idSchema,
    pairingId: idSchema,
    label: {
      type: 'string',
      minLength: 1,
    },
    kind: {
      type: 'string',
      enum: [...LOCATION_PLACE_KIND_VALUES],
    },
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
    radiusMeters: positiveIntegerSchema,
    arrivalReminderEnabled: booleanSchema,
    departureReminderEnabled: booleanSchema,
    isActive: booleanSchema,
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema,
  },
} as const;

export const locationReminderEventSummarySchema = {
  type: 'object',
  required: [
    'id',
    'placeId',
    'pairingId',
    'userId',
    'kind',
    'triggeredAt',
    'capturedAt',
  ],
  properties: {
    id: idSchema,
    placeId: idSchema,
    pairingId: idSchema,
    userId: idSchema,
    kind: {
      type: 'string',
      enum: [...LOCATION_REMINDER_EVENT_KIND_VALUES],
    },
    triggeredAt: dateTimeSchema,
    capturedAt: dateTimeSchema,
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

export const locationReverseGeocodeResponseSchema = {
  type: 'object',
  required: [
    'provider',
    'formattedAddress',
    'country',
    'province',
    'city',
    'district',
    'township',
    'adcode',
    'neighborhood',
    'building',
  ],
  properties: {
    provider: {
      type: 'string',
      const: 'amap',
    },
    formattedAddress: {
      type: 'string',
      minLength: 1,
    },
    country: nullableStringSchema,
    province: nullableStringSchema,
    city: nullableStringSchema,
    district: nullableStringSchema,
    township: nullableStringSchema,
    adcode: nullableStringSchema,
    neighborhood: nullableStringSchema,
    building: nullableStringSchema,
  },
} as const;

export const nullableCapturedAtSchema = nullableDateTimeSchema;
