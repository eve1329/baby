import { randomUUID } from 'node:crypto';
import type {
  LocationPointSummary,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  UploadLocationSampleRequest,
  UploadLocationSampleResponse,
} from '@baby/shared';
import type { Pool, PoolClient } from 'pg';
import {
  PairingError,
  requireSharingContext,
  type Queryable,
} from '../pairing/service.js';
import type { LocationRealtimeHub } from './realtime.js';

type LocationPointRow = {
  id: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  source: 'device' | 'debug';
  captured_at: Date;
  received_at: Date;
};

const historyWindowMs = 7 * 24 * 60 * 60 * 1000;
const cleanupIntervalMs = 15 * 60 * 1000;

export class LocationService {
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly realtimeHub: LocationRealtimeHub,
  ) {}

  startCleanupScheduler() {
    if (this.cleanupTimer) {
      return;
    }

    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredLocations().catch(() => undefined);
    }, cleanupIntervalMs);
    this.cleanupTimer.unref();
  }

  stopCleanupScheduler() {
    if (!this.cleanupTimer) {
      return;
    }

    clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
  }

  async uploadLocationSample(
    userId: string,
    input: UploadLocationSampleRequest,
  ): Promise<UploadLocationSampleResponse> {
    const result = await this.withTransaction(async (client) => {
      await this.cleanupExpiredLocations(client);

      const context = await requireSharingContext(client, userId);

      if (context.self_status !== 'enabled') {
        throw new PairingError(409, 'Enable sharing before uploading location.');
      }

      const now = new Date();
      const capturedAt = parseCapturedAt(input.capturedAt, now);
      const location = await insertLocationPoint(client, {
        accuracyMeters: normalizeAccuracy(input.accuracyMeters),
        capturedAt,
        latitude: input.latitude,
        longitude: input.longitude,
        pairingId: context.pairing_id,
        receivedAt: now,
        source: input.source ?? 'device',
        userId,
      });

      return {
        context,
        location,
      };
    });

    this.realtimeHub.publishPartnerLocation(
      result.context.partner_user_id,
      result.context.pairing_id,
      {
        email: result.context.self_user_email,
        id: result.context.self_user_id,
      },
      result.location,
    );

    return {
      location: result.location,
    };
  }

  async getLatestPartnerLocation(
    userId: string,
  ): Promise<PartnerLatestLocationResponse> {
    await this.cleanupExpiredLocations();

    const context = await requireSharingContext(this.pool, userId);
    const now = new Date();
    const latestLocation =
      context.partner_status === 'enabled'
        ? await findLatestLocationPoint(
            this.pool,
            context.pairing_id,
            context.partner_user_id,
            buildWindowStart(now),
          )
        : null;

    return {
      latestLocation,
      pairing: {
        createdAt: context.pairing_created_at.toISOString(),
        id: context.pairing_id,
        partner: {
          email: context.partner_user_email,
          id: context.partner_user_id,
        },
      },
      partner: {
        email: context.partner_user_email,
        id: context.partner_user_id,
      },
      serverTime: now.toISOString(),
      sharingStatus: context.partner_status,
    };
  }

  async getPartnerLocationHistory(
    userId: string,
  ): Promise<PartnerLocationHistoryResponse> {
    await this.cleanupExpiredLocations();

    const context = await requireSharingContext(this.pool, userId);
    const now = new Date();
    const windowStart = buildWindowStart(now);
    const history =
      context.partner_status === 'enabled'
        ? await listLocationHistory(
            this.pool,
            context.pairing_id,
            context.partner_user_id,
            windowStart,
          )
        : [];

    return {
      history,
      pairing: {
        createdAt: context.pairing_created_at.toISOString(),
        id: context.pairing_id,
        partner: {
          email: context.partner_user_email,
          id: context.partner_user_id,
        },
      },
      partner: {
        email: context.partner_user_email,
        id: context.partner_user_id,
      },
      serverTime: now.toISOString(),
      sharingStatus: context.partner_status,
      windowStart: windowStart.toISOString(),
    };
  }

  async cleanupExpiredLocations(queryable: Queryable = this.pool) {
    await queryable.query(
      `
        DELETE FROM location_points
        WHERE captured_at < NOW() - INTERVAL '7 days'
      `,
    );
  }

  private async withTransaction<T>(
    handler: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      const result = await handler(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function insertLocationPoint(
  client: PoolClient,
  input: {
    accuracyMeters: number | null;
    capturedAt: Date;
    latitude: number;
    longitude: number;
    pairingId: string;
    receivedAt: Date;
    source: 'device' | 'debug';
    userId: string;
  },
) {
  const result = await client.query<LocationPointRow>(
    `
      INSERT INTO location_points (
        id,
        pairing_id,
        user_id,
        latitude,
        longitude,
        accuracy_meters,
        source,
        captured_at,
        received_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING
        id,
        latitude,
        longitude,
        accuracy_meters,
        source,
        captured_at,
        received_at
    `,
    [
      randomUUID(),
      input.pairingId,
      input.userId,
      input.latitude,
      input.longitude,
      input.accuracyMeters,
      input.source,
      input.capturedAt,
      input.receivedAt,
    ],
  );

  return toLocationPointSummary(result.rows[0] as LocationPointRow);
}

async function findLatestLocationPoint(
  queryable: Queryable,
  pairingId: string,
  partnerUserId: string,
  windowStart: Date,
) {
  const result = await queryable.query<LocationPointRow>(
    `
      SELECT
        id,
        latitude,
        longitude,
        accuracy_meters,
        source,
        captured_at,
        received_at
      FROM location_points
      WHERE pairing_id = $1
        AND user_id = $2
        AND captured_at >= $3
      ORDER BY captured_at DESC, received_at DESC
      LIMIT 1
    `,
    [pairingId, partnerUserId, windowStart],
  );

  return result.rows[0] ? toLocationPointSummary(result.rows[0]) : null;
}

async function listLocationHistory(
  queryable: Queryable,
  pairingId: string,
  partnerUserId: string,
  windowStart: Date,
) {
  const result = await queryable.query<LocationPointRow>(
    `
      SELECT
        id,
        latitude,
        longitude,
        accuracy_meters,
        source,
        captured_at,
        received_at
      FROM location_points
      WHERE pairing_id = $1
        AND user_id = $2
        AND captured_at >= $3
      ORDER BY captured_at DESC, received_at DESC
    `,
    [pairingId, partnerUserId, windowStart],
  );

  return result.rows.map(toLocationPointSummary);
}

function toLocationPointSummary(row: LocationPointRow): LocationPointSummary {
  return {
    accuracyMeters: row.accuracy_meters,
    capturedAt: row.captured_at.toISOString(),
    id: row.id,
    latitude: row.latitude,
    longitude: row.longitude,
    receivedAt: row.received_at.toISOString(),
    source: row.source,
  };
}

function parseCapturedAt(rawValue: string | undefined, fallback: Date) {
  if (!rawValue) {
    return fallback;
  }

  const parsed = new Date(rawValue);

  if (Number.isNaN(parsed.getTime())) {
    throw new PairingError(400, 'capturedAt must be a valid ISO-8601 timestamp.');
  }

  return parsed;
}

function normalizeAccuracy(value: number | null | undefined) {
  if (value === null || value === undefined) {
    return null;
  }

  if (!Number.isFinite(value) || value < 0) {
    throw new PairingError(400, 'accuracyMeters must be zero or greater.');
  }

  return value;
}

function buildWindowStart(now: Date) {
  return new Date(now.getTime() - historyWindowMs);
}
