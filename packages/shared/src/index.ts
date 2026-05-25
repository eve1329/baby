export const HEALTH_RESPONSE_SCHEMA_ID = 'baby.health.response';

export const healthResponseSchema = {
  $id: HEALTH_RESPONSE_SCHEMA_ID,
  type: 'object',
  required: ['status', 'service'],
  properties: {
    status: {
      type: 'string',
      const: 'ok',
    },
    service: {
      type: 'string',
      const: 'api',
    },
  },
} as const;

export type HealthResponse = {
  status: 'ok';
  service: 'api';
};

export * from './auth.js';
export * from './location.js';
export * from './pairing.js';
export * from './sharing.js';
