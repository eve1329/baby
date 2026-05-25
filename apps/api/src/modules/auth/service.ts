import { randomBytes, randomUUID, createHash } from 'node:crypto';
import argon2 from 'argon2';
import { jwtVerify, SignJWT, errors as joseErrors } from 'jose';
import type { Pool, PoolClient } from 'pg';
import type { PairingSummary } from '@baby/shared';
import type { AppConfig } from '../../config.js';
import { findActivePairingSummary } from '../pairing/service.js';

export type AuthPlatform = 'ios' | 'android';

export type AuthCredentials = {
  email: string;
  password: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};

export type SessionState = {
  user: {
    id: string;
    email: string;
  };
  session: {
    id: string;
    deviceId: string;
    platform: AuthPlatform;
    deviceLabel: string;
  };
  pairing: PairingSummary;
};

export type AuthResponse = SessionState & {
  accessToken: string;
  refreshToken: string;
};

type UserRecord = {
  id: string;
  email: string;
  password_hash: string;
};

type DeviceRecord = {
  id: string;
  device_identifier: string;
  platform: AuthPlatform;
  device_label: string;
};

type SessionRecord = {
  session_id: string;
  user_id: string;
  email: string;
  device_identifier: string;
  platform: AuthPlatform;
  device_label: string;
};

type JwtClaims = {
  sid: string;
  did: string;
  platform: AuthPlatform;
};

export class AuthError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export class AuthService {
  private readonly jwtSecret: Uint8Array;
  private readonly schemaLockId = 36235001;

  constructor(
    private readonly pool: Pool,
    private readonly config: AppConfig,
  ) {
    this.jwtSecret = new TextEncoder().encode(config.tokenSecret);
  }

  async initialize() {
    await this.withTransaction(async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [
        this.schemaLockId,
      ]);

      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id UUID PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );

        CREATE TABLE IF NOT EXISTS devices (
          id UUID PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          device_identifier TEXT NOT NULL,
          platform TEXT NOT NULL CHECK (platform IN ('ios', 'android')),
          device_label TEXT NOT NULL,
          last_seen_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          UNIQUE (user_id, device_identifier)
        );

        CREATE TABLE IF NOT EXISTS sessions (
          id UUID PRIMARY KEY,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
          refresh_token_hash TEXT NOT NULL UNIQUE,
          expires_at TIMESTAMPTZ NOT NULL,
          revoked_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pairings (
          id UUID PRIMARY KEY,
          created_at TIMESTAMPTZ NOT NULL
        );

        CREATE TABLE IF NOT EXISTS pairing_members (
          pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          PRIMARY KEY (pairing_id, user_id),
          UNIQUE (user_id)
        );

        CREATE TABLE IF NOT EXISTS pairing_invitations (
          id UUID PRIMARY KEY,
          inviter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          invitee_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (
            status IN ('pending', 'accepted', 'declined', 'expired', 'invalidated')
          ),
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          responded_at TIMESTAMPTZ,
          CHECK (inviter_user_id <> invitee_user_id)
        );

        CREATE TABLE IF NOT EXISTS sharing_consents (
          pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          status TEXT NOT NULL CHECK (
            status IN ('disabled', 'enabled', 'paused', 'revoked')
          ),
          enabled_at TIMESTAMPTZ,
          paused_at TIMESTAMPTZ,
          revoked_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL,
          PRIMARY KEY (pairing_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS location_points (
          id UUID PRIMARY KEY,
          pairing_id UUID NOT NULL REFERENCES pairings(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          latitude DOUBLE PRECISION NOT NULL,
          longitude DOUBLE PRECISION NOT NULL,
          accuracy_meters DOUBLE PRECISION,
          source TEXT NOT NULL CHECK (source IN ('device', 'debug')),
          captured_at TIMESTAMPTZ NOT NULL,
          received_at TIMESTAMPTZ NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_devices_user_id ON devices(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_device_id ON sessions(device_id);
        CREATE INDEX IF NOT EXISTS idx_pairing_invitations_inviter
          ON pairing_invitations(inviter_user_id);
        CREATE INDEX IF NOT EXISTS idx_pairing_invitations_invitee
          ON pairing_invitations(invitee_user_id);
        CREATE INDEX IF NOT EXISTS idx_pairing_invitations_status
          ON pairing_invitations(status);
        CREATE INDEX IF NOT EXISTS idx_location_points_pairing_user_captured
          ON location_points(pairing_id, user_id, captured_at DESC, received_at DESC);
      `);
    });
  }

  async register(input: AuthCredentials): Promise<AuthResponse> {
    const email = normalizeEmail(input.email);
    const passwordHash = await argon2.hash(input.password, {
      type: argon2.argon2id,
    });

    return this.withTransaction(async (client) => {
      const now = new Date();
      const userId = randomUUID();

      try {
        await client.query(
          `
            INSERT INTO users (id, email, password_hash, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $4)
          `,
          [userId, email, passwordHash, now],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new AuthError(409, 'An account with this email already exists.');
        }

        throw error;
      }

      const user: UserRecord = {
        id: userId,
        email,
        password_hash: passwordHash,
      };

      const device = await this.upsertDevice(client, user.id, input, now);
      return this.createSessionResponse(client, user, device, now);
    });
  }

  async login(input: AuthCredentials): Promise<AuthResponse> {
    const email = normalizeEmail(input.email);

    return this.withTransaction(async (client) => {
      const userResult = await client.query<UserRecord>(
        `
          SELECT id, email, password_hash
          FROM users
          WHERE email = $1
        `,
        [email],
      );

      const user = userResult.rows[0];

      if (!user) {
        throw new AuthError(401, 'Invalid email or password.');
      }

      const passwordMatches = await argon2.verify(
        user.password_hash,
        input.password,
      );

      if (!passwordMatches) {
        throw new AuthError(401, 'Invalid email or password.');
      }

      const now = new Date();
      const device = await this.upsertDevice(client, user.id, input, now);

      return this.createSessionResponse(client, user, device, now);
    });
  }

  async refresh(refreshToken: string): Promise<AuthResponse> {
    const refreshTokenHash = hashToken(refreshToken);

    return this.withTransaction(async (client) => {
      const session = await this.findActiveSessionByRefreshHash(
        client,
        refreshTokenHash,
      );

      if (!session) {
        throw new AuthError(401, 'Session expired. Please log in again.');
      }

      const nextRefreshToken = generateRefreshToken();
      const nextRefreshTokenHash = hashToken(nextRefreshToken);
      const expiresAt = addDays(this.config.refreshSessionTtlDays);
      const now = new Date();

      await client.query(
        `
          UPDATE sessions
          SET refresh_token_hash = $2,
              expires_at = $3,
              updated_at = $4
          WHERE id = $1
        `,
        [session.session_id, nextRefreshTokenHash, expiresAt, now],
      );

      await client.query(
        `
          UPDATE devices
          SET last_seen_at = $2,
              updated_at = $2
          WHERE user_id = $1 AND device_identifier = $3
        `,
        [session.user_id, now, session.device_identifier],
      );

      const accessToken = await this.signAccessToken(session);
      const sessionState = await buildSessionState(client, session);

      return {
        ...sessionState,
        accessToken,
        refreshToken: nextRefreshToken,
      };
    });
  }

  async authenticate(accessToken: string): Promise<SessionState> {
    let claims: JwtClaims;
    let subject: string;

    try {
      const verification = await jwtVerify(accessToken, this.jwtSecret, {
        issuer: 'baby-api',
      });

      if (
        typeof verification.payload.sub !== 'string' ||
        typeof verification.payload.sid !== 'string' ||
        typeof verification.payload.did !== 'string' ||
        (verification.payload.platform !== 'ios' &&
          verification.payload.platform !== 'android')
      ) {
        throw new AuthError(401, 'Authentication required.');
      }

      subject = verification.payload.sub;
      claims = {
        sid: verification.payload.sid,
        did: verification.payload.did,
        platform: verification.payload.platform,
      };
    } catch (error) {
      if (
        error instanceof AuthError ||
        error instanceof joseErrors.JWTExpired ||
        error instanceof joseErrors.JWTInvalid
      ) {
        throw new AuthError(401, 'Authentication required.');
      }

      throw error;
    }

    const session = await this.findActiveSessionById(claims.sid);

    if (!session || session.user_id !== subject || session.device_identifier !== claims.did) {
      throw new AuthError(401, 'Authentication required.');
    }

    return buildSessionState(this.pool, session);
  }

  async logout(sessionId: string) {
    await this.pool.query(
      `
        UPDATE sessions
        SET revoked_at = NOW(),
            updated_at = NOW()
        WHERE id = $1 AND revoked_at IS NULL
      `,
      [sessionId],
    );
  }

  private async createSessionResponse(
    client: PoolClient,
    user: UserRecord,
    device: DeviceRecord,
    now: Date,
  ): Promise<AuthResponse> {
    await client.query(
      `
        UPDATE sessions
        SET revoked_at = $2,
            updated_at = $2
        WHERE device_id = $1
          AND revoked_at IS NULL
      `,
      [device.id, now],
    );

    const refreshToken = generateRefreshToken();
    const refreshTokenHash = hashToken(refreshToken);
    const sessionId = randomUUID();
    const expiresAt = addDays(this.config.refreshSessionTtlDays);

    await client.query(
      `
        INSERT INTO sessions (
          id,
          user_id,
          device_id,
          refresh_token_hash,
          expires_at,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $6)
      `,
      [sessionId, user.id, device.id, refreshTokenHash, expiresAt, now],
    );

    const sessionRecord: SessionRecord = {
      session_id: sessionId,
      user_id: user.id,
      email: user.email,
      device_identifier: device.device_identifier,
      platform: device.platform,
      device_label: device.device_label,
    };

    const accessToken = await this.signAccessToken(sessionRecord);
    const sessionState = await buildSessionState(client, sessionRecord);

    return {
      ...sessionState,
      accessToken,
      refreshToken,
    };
  }

  private async upsertDevice(
    client: PoolClient,
    userId: string,
    input: AuthCredentials,
    now: Date,
  ): Promise<DeviceRecord> {
    const deviceResult = await client.query<DeviceRecord>(
      `
        INSERT INTO devices (
          id,
          user_id,
          device_identifier,
          platform,
          device_label,
          last_seen_at,
          created_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $6, $6)
        ON CONFLICT (user_id, device_identifier)
        DO UPDATE SET
          platform = EXCLUDED.platform,
          device_label = EXCLUDED.device_label,
          last_seen_at = EXCLUDED.last_seen_at,
          updated_at = EXCLUDED.updated_at
        RETURNING id, device_identifier, platform, device_label
      `,
      [
        randomUUID(),
        userId,
        input.deviceId.trim(),
        input.platform,
        input.deviceLabel.trim(),
        now,
      ],
    );

    return deviceResult.rows[0];
  }

  private async findActiveSessionById(sessionId: string) {
    const sessionResult = await this.pool.query<SessionRecord>(
      `
        SELECT
          s.id AS session_id,
          u.id AS user_id,
          u.email AS email,
          d.device_identifier AS device_identifier,
          d.platform AS platform,
          d.device_label AS device_label
        FROM sessions s
        INNER JOIN users u ON u.id = s.user_id
        INNER JOIN devices d ON d.id = s.device_id
        WHERE s.id = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > NOW()
      `,
      [sessionId],
    );

    return sessionResult.rows[0] ?? null;
  }

  private async findActiveSessionByRefreshHash(
    client: PoolClient,
    refreshTokenHash: string,
  ) {
    const sessionResult = await client.query<SessionRecord>(
      `
        SELECT
          s.id AS session_id,
          u.id AS user_id,
          u.email AS email,
          d.device_identifier AS device_identifier,
          d.platform AS platform,
          d.device_label AS device_label
        FROM sessions s
        INNER JOIN users u ON u.id = s.user_id
        INNER JOIN devices d ON d.id = s.device_id
        WHERE s.refresh_token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > NOW()
      `,
      [refreshTokenHash],
    );

    return sessionResult.rows[0] ?? null;
  }

  private async signAccessToken(session: SessionRecord) {
    return new SignJWT({
      sid: session.session_id,
      did: session.device_identifier,
      platform: session.platform,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('baby-api')
      .setSubject(session.user_id)
      .setIssuedAt()
      .setExpirationTime(`${this.config.accessTokenTtlSeconds}s`)
      .sign(this.jwtSecret);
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

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

function generateRefreshToken() {
  return randomBytes(48).toString('base64url');
}

function addDays(days: number) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

async function buildSessionState(
  queryable: Pick<Pool, 'query'> | PoolClient,
  session: SessionRecord,
): Promise<SessionState> {
  return {
    user: {
      id: session.user_id,
      email: session.email,
    },
    session: {
      id: session.session_id,
      deviceId: session.device_identifier,
      platform: session.platform,
      deviceLabel: session.device_label,
    },
    pairing: await findActivePairingSummary(queryable, session.user_id),
  };
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}
