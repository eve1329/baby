import {
  LOCATION_PLACE_KIND_VALUES,
  latestPartnerLocationResponseSchema,
  locationPlaceSummarySchema,
  locationReminderEventSummarySchema,
  partnerLocationHistoryResponseSchema,
  uploadLocationSampleRequestSchema,
  uploadLocationSampleResponseSchema,
} from '@baby/shared';

const latitudeSchema = {
  type: 'number',
  minimum: -90,
  maximum: 90,
} as const;

const longitudeSchema = {
  type: 'number',
  minimum: -180,
  maximum: 180,
} as const;

const radiusMetersSchema = {
  type: 'integer',
  minimum: 1,
} as const;

const booleanSchema = {
  type: 'boolean',
} as const;

const labelSchema = {
  type: 'string',
  minLength: 1,
} as const;

const nullableStringSchema = {
  anyOf: [
    { type: 'string' },
    { type: 'null' },
  ],
} as const;

const placeIdParamSchema = {
  type: 'object',
  required: ['placeId'],
  properties: {
    placeId: {
      type: 'string',
      minLength: 1,
    },
  },
} as const;

export const createLocationPlaceRequestSchema = {
  type: 'object',
  required: [
    'label',
    'kind',
    'latitude',
    'longitude',
    'radiusMeters',
    'arrivalReminderEnabled',
    'departureReminderEnabled',
  ],
  additionalProperties: false,
  properties: {
    label: labelSchema,
    kind: {
      type: 'string',
      enum: [...LOCATION_PLACE_KIND_VALUES],
    },
    latitude: latitudeSchema,
    longitude: longitudeSchema,
    radiusMeters: radiusMetersSchema,
    arrivalReminderEnabled: booleanSchema,
    departureReminderEnabled: booleanSchema,
  },
} as const;

export const updateLocationPlaceRequestSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    label: labelSchema,
    kind: {
      type: 'string',
      enum: [...LOCATION_PLACE_KIND_VALUES],
    },
    latitude: latitudeSchema,
    longitude: longitudeSchema,
    radiusMeters: radiusMetersSchema,
    arrivalReminderEnabled: booleanSchema,
    departureReminderEnabled: booleanSchema,
  },
} as const;

export const locationPlaceParamsSchema = placeIdParamSchema;

export const locationReverseGeocodeQuerySchema = {
  type: 'object',
  required: ['latitude', 'longitude'],
  additionalProperties: false,
  properties: {
    latitude: latitudeSchema,
    longitude: longitudeSchema,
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

export const locationPlaceResponseSchema = {
  type: 'object',
  required: ['place'],
  properties: {
    place: locationPlaceSummarySchema,
  },
} as const;

export const locationPlacesResponseSchema = {
  type: 'object',
  required: ['places'],
  properties: {
    places: {
      type: 'array',
      items: locationPlaceSummarySchema,
    },
  },
} as const;

export const locationReminderEventsResponseSchema = {
  type: 'object',
  required: ['events'],
  properties: {
    events: {
      type: 'array',
      items: locationReminderEventSummarySchema,
    },
  },
} as const;

export {
  latestPartnerLocationResponseSchema,
  locationPlaceSummarySchema,
  locationReminderEventSummarySchema,
  partnerLocationHistoryResponseSchema,
  uploadLocationSampleRequestSchema,
  uploadLocationSampleResponseSchema,
};
