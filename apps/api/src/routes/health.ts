import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { getDatabaseMigrationState } from '../database/migrations.js';

type HealthRouteOptions = {
  pool: Pool;
};

type ReadinessReason =
  | 'database_unavailable'
  | 'database_not_initialized'
  | 'pending_migrations'
  | 'migration_history_incompatible';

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

const readyResponseSchema = {
  type: 'object',
  required: ['status', 'service'],
  properties: {
    status: {
      type: 'string',
      const: 'ready',
    },
    service: {
      type: 'string',
      const: 'api',
    },
  },
} as const;

const notReadyResponseSchema = {
  type: 'object',
  required: ['status', 'service', 'reason'],
  properties: {
    status: {
      type: 'string',
      const: 'not_ready',
    },
    service: {
      type: 'string',
      const: 'api',
    },
    reason: {
      type: 'string',
      enum: [
        'database_unavailable',
        'database_not_initialized',
        'pending_migrations',
        'migration_history_incompatible',
      ],
    },
  },
} as const;

export async function registerHealthRoutes(
  app: FastifyInstance,
  { pool }: HealthRouteOptions,
) {
  app.get(
    '/health',
    {
      schema: {
        response: {
          200: healthResponseSchema,
        },
      },
    },
    async () => ({
      status: 'ok',
      service: 'api',
    }),
  );

  app.get(
    '/ready',
    {
      schema: {
        response: {
          200: readyResponseSchema,
          503: notReadyResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const readiness = await checkReadiness(pool);

      if (!readiness.ready) {
        return reply.code(503).send({
          status: 'not_ready',
          service: 'api',
          reason: readiness.reason,
        });
      }

      return {
        status: 'ready',
        service: 'api',
      };
    },
  );
}

async function checkReadiness(
  pool: Pool,
): Promise<{ ready: true } | { ready: false; reason: ReadinessReason }> {
  try {
    const state = await getDatabaseMigrationState(pool);

    if (!state.migrationTableExists) {
      return {
        ready: false,
        reason: 'database_not_initialized',
      };
    }

    if (
      state.missingMigrations.length > 0 ||
      state.changedMigrations.length > 0
    ) {
      return {
        ready: false,
        reason: 'migration_history_incompatible',
      };
    }

    if (state.pendingMigrations.length > 0) {
      return {
        ready: false,
        reason: 'pending_migrations',
      };
    }

    return { ready: true };
  } catch {
    return {
      ready: false,
      reason: 'database_unavailable',
    };
  }
}
