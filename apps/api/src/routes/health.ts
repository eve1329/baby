import type { FastifyInstance } from 'fastify';

const healthResponseSchema = {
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

export async function registerHealthRoutes(app: FastifyInstance) {
  app.get('/health', {
    schema: {
      response: {
        200: healthResponseSchema,
      },
    },
  }, async () => ({
    status: 'ok',
    service: 'api',
  }));
}
