import { randomUUID } from 'node:crypto';
import type {
  LocationPlaceKind,
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReverseGeocodeResponse,
  LocationReminderEventKind,
  LocationReminderEventSummary,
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
  type SharingContextRow,
} from '../pairing/service.js';
import { AMapReverseGeocodeClient } from './amap.js';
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

type LocationPlaceRow = {
  id: string;
  pairing_id: string;
  label: string;
  kind: LocationPlaceKind;
  latitude: number;
  longitude: number;
  radius_meters: number;
  arrival_reminder_enabled: boolean;
  departure_reminder_enabled: boolean;
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
};

type LocationReminderEventRow = {
  id: string;
  place_id: string;
  pairing_id: string;
  user_id: string;
  kind: LocationReminderEventKind;
  triggered_at: Date;
  captured_at: Date;
};

type CreateLocationPlaceInput = {
  label: string;
  kind: LocationPlaceKind;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  arrivalReminderEnabled: boolean;
  departureReminderEnabled: boolean;
};

type UpdateLocationPlaceInput = Partial<CreateLocationPlaceInput>;

type ReminderEventWithPlace = {
  event: LocationReminderEventSummary;
  place: LocationPlaceSummary;
};

const historyWindowMs = 7 * 24 * 60 * 60 * 1000;
const cleanupIntervalMs = 15 * 60 * 1000;
const earthRadiusMeters = 6_371_000;

export class LocationService {
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly realtimeHub: LocationRealtimeHub,
    private readonly amapClient: AMapReverseGeocodeClient,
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

  async createPlace(
    userId: string,
    input: CreateLocationPlaceInput,
  ): Promise<{ place: LocationPlaceSummary }> {
    return this.withTransaction(async (client) => {
      const context = await requireSharingContext(client, userId);
      const now = new Date();
      const result = await client.query<LocationPlaceRow>(
        `
          INSERT INTO location_places (
            id,
            pairing_id,
            label,
            kind,
            latitude,
            longitude,
            radius_meters,
            arrival_reminder_enabled,
            departure_reminder_enabled,
            is_active,
            created_at,
            updated_at
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, TRUE, $10, $10)
          RETURNING
            id,
            pairing_id,
            label,
            kind,
            latitude,
            longitude,
            radius_meters,
            arrival_reminder_enabled,
            departure_reminder_enabled,
            is_active,
            created_at,
            updated_at
        `,
        [
          randomUUID(),
          context.pairing_id,
          normalizePlaceLabel(input.label),
          input.kind,
          input.latitude,
          input.longitude,
          normalizeRadiusMeters(input.radiusMeters),
          input.arrivalReminderEnabled,
          input.departureReminderEnabled,
          now,
        ],
      );

      return {
        place: toLocationPlaceSummary(result.rows[0] as LocationPlaceRow),
      };
    });
  }

  async listPlaces(
    userId: string,
  ): Promise<{ places: LocationPlaceSummary[] }> {
    const context = await requireSharingContext(this.pool, userId);
    const places = await listPlacesForPairing(this.pool, context.pairing_id);

    return {
      places,
    };
  }

  async updatePlace(
    userId: string,
    placeId: string,
    input: UpdateLocationPlaceInput,
  ): Promise<{ place: LocationPlaceSummary }> {
    return this.withTransaction(async (client) => {
      const context = await requireSharingContext(client, userId);
      const existing = await findPlaceForPairing(client, context.pairing_id, placeId);

      if (!existing) {
        throw new PairingError(404, 'Place not found.');
      }

      const now = new Date();
      const result = await client.query<LocationPlaceRow>(
        `
          UPDATE location_places
          SET
            label = $3,
            kind = $4,
            latitude = $5,
            longitude = $6,
            radius_meters = $7,
            arrival_reminder_enabled = $8,
            departure_reminder_enabled = $9,
            updated_at = $10
          WHERE id = $1
            AND pairing_id = $2
          RETURNING
            id,
            pairing_id,
            label,
            kind,
            latitude,
            longitude,
            radius_meters,
            arrival_reminder_enabled,
            departure_reminder_enabled,
            is_active,
            created_at,
            updated_at
        `,
        [
          placeId,
          context.pairing_id,
          input.label === undefined
            ? existing.label
            : normalizePlaceLabel(input.label),
          input.kind ?? existing.kind,
          input.latitude ?? existing.latitude,
          input.longitude ?? existing.longitude,
          input.radiusMeters === undefined
            ? existing.radius_meters
            : normalizeRadiusMeters(input.radiusMeters),
          input.arrivalReminderEnabled ?? existing.arrival_reminder_enabled,
          input.departureReminderEnabled ?? existing.departure_reminder_enabled,
          now,
        ],
      );

      return {
        place: toLocationPlaceSummary(result.rows[0] as LocationPlaceRow),
      };
    });
  }

  async pausePlace(
    userId: string,
    placeId: string,
  ): Promise<{ place: LocationPlaceSummary }> {
    return {
      place: await this.setPlaceActiveState(userId, placeId, false),
    };
  }

  async resumePlace(
    userId: string,
    placeId: string,
  ): Promise<{ place: LocationPlaceSummary }> {
    return {
      place: await this.setPlaceActiveState(userId, placeId, true),
    };
  }

  async deletePlace(userId: string, placeId: string): Promise<void> {
    await this.withTransaction(async (client) => {
      const context = await requireSharingContext(client, userId);
      const result = await client.query<{ id: string }>(
        `
          DELETE FROM location_places
          WHERE id = $1
            AND pairing_id = $2
          RETURNING id
        `,
        [placeId, context.pairing_id],
      );

      if (result.rowCount === 0) {
        throw new PairingError(404, 'Place not found.');
      }
    });
  }

  async listReminderEvents(
    userId: string,
  ): Promise<{ events: LocationReminderEventSummary[] }> {
    const context = await requireSharingContext(this.pool, userId);
    const result = await this.pool.query<LocationReminderEventRow>(
      `
        SELECT
          id,
          place_id,
          pairing_id,
          user_id,
          kind,
          triggered_at,
          captured_at
        FROM location_reminder_events
        WHERE pairing_id = $1
        ORDER BY triggered_at DESC, created_at DESC
        LIMIT 50
      `,
      [context.pairing_id],
    );

    return {
      events: result.rows.map(toLocationReminderEventSummary),
    };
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
      const reminderEvents = await evaluateReminderEvents(client, context, {
        capturedAt,
        latitude: input.latitude,
        longitude: input.longitude,
        receivedAt: now,
      });

      return {
        context,
        location,
        reminderEvents,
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

    for (const reminder of result.reminderEvents) {
      this.realtimeHub.publishReminderEvent(
        result.context.self_user_id,
        reminder.place,
        reminder.event,
      );
      this.realtimeHub.publishReminderEvent(
        result.context.partner_user_id,
        reminder.place,
        reminder.event,
      );
    }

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

  async reverseGeocodeLocation(
    userId: string,
    latitude: number,
    longitude: number,
  ): Promise<LocationReverseGeocodeResponse> {
    await requireSharingContext(this.pool, userId);
    return await this.amapClient.reverseGeocode(latitude, longitude);
  }

  async cleanupExpiredLocations(queryable: Queryable = this.pool) {
    await queryable.query(
      `
        DELETE FROM location_points
        WHERE captured_at < NOW() - INTERVAL '7 days'
      `,
    );
  }

  private async setPlaceActiveState(
    userId: string,
    placeId: string,
    isActive: boolean,
  ) {
    return this.withTransaction(async (client) => {
      const context = await requireSharingContext(client, userId);
      const result = await client.query<LocationPlaceRow>(
        `
          UPDATE location_places
          SET
            is_active = $3,
            updated_at = $4
          WHERE id = $1
            AND pairing_id = $2
          RETURNING
            id,
            pairing_id,
            label,
            kind,
            latitude,
            longitude,
            radius_meters,
            arrival_reminder_enabled,
            departure_reminder_enabled,
            is_active,
            created_at,
            updated_at
        `,
        [placeId, context.pairing_id, isActive, new Date()],
      );

      if (result.rowCount === 0) {
        throw new PairingError(404, 'Place not found.');
      }

      return toLocationPlaceSummary(result.rows[0] as LocationPlaceRow);
    });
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

async function evaluateReminderEvents(
  client: PoolClient,
  context: SharingContextRow,
  location: {
    capturedAt: Date;
    latitude: number;
    longitude: number;
    receivedAt: Date;
  },
): Promise<ReminderEventWithPlace[]> {
  const places = await listActivePlaceRows(client, context.pairing_id);

  if (places.length === 0) {
    return [];
  }

  const previousLocation = await findPreviousLocationPoint(
    client,
    context.pairing_id,
    context.self_user_id,
    location.capturedAt,
    location.receivedAt,
  );

  if (!previousLocation) {
    return [];
  }

  const reminderEvents: ReminderEventWithPlace[] = [];

  for (const place of places) {
    const wasInside = isPointInsidePlace(previousLocation, place);
    const isInside = isPointInsidePlace(location, place);

    if (!wasInside && isInside && place.arrival_reminder_enabled) {
      reminderEvents.push(
        await insertReminderEvent(client, place, context, 'arrival', location),
      );
    }

    if (wasInside && !isInside && place.departure_reminder_enabled) {
      reminderEvents.push(
        await insertReminderEvent(client, place, context, 'departure', location),
      );
    }
  }

  return reminderEvents.sort((left, right) => {
    return right.event.triggeredAt.localeCompare(left.event.triggeredAt);
  });
}

async function insertReminderEvent(
  client: PoolClient,
  place: LocationPlaceRow,
  context: SharingContextRow,
  kind: LocationReminderEventKind,
  location: {
    capturedAt: Date;
  },
): Promise<ReminderEventWithPlace> {
  const triggeredAt = new Date();
  const eventId = randomUUID();
  const result = await client.query<LocationReminderEventRow>(
    `
      INSERT INTO location_reminder_events (
        id,
        place_id,
        pairing_id,
        user_id,
        kind,
        triggered_at,
        captured_at,
        created_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $6)
      RETURNING
        id,
        place_id,
        pairing_id,
        user_id,
        kind,
        triggered_at,
        captured_at
    `,
    [
      eventId,
      place.id,
      context.pairing_id,
      context.self_user_id,
      kind,
      triggeredAt,
      location.capturedAt,
    ],
  );

  return {
    event: toLocationReminderEventSummary(
      result.rows[0] as LocationReminderEventRow,
    ),
    place: toLocationPlaceSummary(place),
  };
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

async function findPreviousLocationPoint(
  queryable: Queryable,
  pairingId: string,
  userId: string,
  capturedAt: Date,
  receivedAt: Date,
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
        AND (
          captured_at < $3
          OR (captured_at = $3 AND received_at < $4)
        )
      ORDER BY captured_at DESC, received_at DESC
      LIMIT 1
    `,
    [pairingId, userId, capturedAt, receivedAt],
  );

  return result.rows[0] ?? null;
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

async function listActivePlaceRows(queryable: Queryable, pairingId: string) {
  const result = await queryable.query<LocationPlaceRow>(
    `
      SELECT
        id,
        pairing_id,
        label,
        kind,
        latitude,
        longitude,
        radius_meters,
        arrival_reminder_enabled,
        departure_reminder_enabled,
        is_active,
        created_at,
        updated_at
      FROM location_places
      WHERE pairing_id = $1
        AND is_active = TRUE
      ORDER BY created_at ASC
    `,
    [pairingId],
  );

  return result.rows;
}

async function listPlacesForPairing(queryable: Queryable, pairingId: string) {
  const result = await queryable.query<LocationPlaceRow>(
    `
      SELECT
        id,
        pairing_id,
        label,
        kind,
        latitude,
        longitude,
        radius_meters,
        arrival_reminder_enabled,
        departure_reminder_enabled,
        is_active,
        created_at,
        updated_at
      FROM location_places
      WHERE pairing_id = $1
      ORDER BY
        CASE kind WHEN 'home' THEN 0 ELSE 1 END ASC,
        created_at ASC
    `,
    [pairingId],
  );

  return result.rows.map(toLocationPlaceSummary);
}

async function findPlaceForPairing(
  queryable: Queryable,
  pairingId: string,
  placeId: string,
) {
  const result = await queryable.query<LocationPlaceRow>(
    `
      SELECT
        id,
        pairing_id,
        label,
        kind,
        latitude,
        longitude,
        radius_meters,
        arrival_reminder_enabled,
        departure_reminder_enabled,
        is_active,
        created_at,
        updated_at
      FROM location_places
      WHERE pairing_id = $1
        AND id = $2
      LIMIT 1
    `,
    [pairingId, placeId],
  );

  return result.rows[0] ?? null;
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

function toLocationPlaceSummary(row: LocationPlaceRow): LocationPlaceSummary {
  return {
    arrivalReminderEnabled: row.arrival_reminder_enabled,
    createdAt: row.created_at.toISOString(),
    departureReminderEnabled: row.departure_reminder_enabled,
    id: row.id,
    isActive: row.is_active,
    kind: row.kind,
    label: row.label,
    latitude: row.latitude,
    longitude: row.longitude,
    pairingId: row.pairing_id,
    radiusMeters: row.radius_meters,
    updatedAt: row.updated_at.toISOString(),
  };
}

function toLocationReminderEventSummary(
  row: LocationReminderEventRow,
): LocationReminderEventSummary {
  return {
    capturedAt: row.captured_at.toISOString(),
    id: row.id,
    kind: row.kind,
    pairingId: row.pairing_id,
    placeId: row.place_id,
    triggeredAt: row.triggered_at.toISOString(),
    userId: row.user_id,
  };
}

function isPointInsidePlace(
  point: {
    latitude: number;
    longitude: number;
  },
  place: Pick<LocationPlaceRow, 'latitude' | 'longitude' | 'radius_meters'>,
) {
  return (
    calculateDistanceMeters(
      point.latitude,
      point.longitude,
      place.latitude,
      place.longitude,
    ) <= place.radius_meters
  );
}

function calculateDistanceMeters(
  startLatitude: number,
  startLongitude: number,
  endLatitude: number,
  endLongitude: number,
) {
  const latitudeDelta = toRadians(endLatitude - startLatitude);
  const longitudeDelta = toRadians(endLongitude - startLongitude);
  const startLatitudeRadians = toRadians(startLatitude);
  const endLatitudeRadians = toRadians(endLatitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(startLatitudeRadians) *
      Math.cos(endLatitudeRadians) *
      Math.sin(longitudeDelta / 2) ** 2;

  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(haversine));
}

function toRadians(value: number) {
  return (value * Math.PI) / 180;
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

function normalizePlaceLabel(value: string) {
  const normalized = value.trim();

  if (!normalized) {
    throw new PairingError(400, 'label must not be empty.');
  }

  return normalized;
}

function normalizeRadiusMeters(value: number) {
  if (!Number.isInteger(value) || value < 1) {
    throw new PairingError(400, 'radiusMeters must be a positive integer.');
  }

  return value;
}

function buildWindowStart(now: Date) {
  return new Date(now.getTime() - historyWindowMs);
}
