import { randomUUID } from 'node:crypto';
import type {
  AcceptPairingInvitationResponse,
  ActivePairingSummary,
  CreatePairingInvitationResponse,
  PairingActiveResponse,
  PairingInvitationResponse,
  PairingInvitationListResponse,
  PairingInvitationStatus,
  PairingInvitationSummary,
  SharingStateResponse,
  SharingStatus,
} from '@baby/shared';
import type { Pool, PoolClient } from 'pg';

export type Queryable = Pick<Pool, 'query'> | PoolClient;

type UserRow = {
  id: string;
  email: string;
};

type PairingSummaryRow = {
  pairing_id: string;
  pairing_created_at: Date;
  partner_id: string;
  partner_email: string;
};

type InvitationRow = {
  invitation_id: string;
  inviter_user_id: string;
  inviter_email: string;
  invitee_user_id: string;
  invitee_email: string;
  status: PairingInvitationStatus;
  expires_at: Date;
  created_at: Date;
  responded_at: Date | null;
};

export type SharingContextRow = {
  pairing_id: string;
  pairing_created_at: Date;
  self_user_id: string;
  self_user_email: string;
  self_status: SharingStatus;
  self_enabled_at: Date | null;
  self_paused_at: Date | null;
  self_revoked_at: Date | null;
  self_updated_at: Date;
  partner_user_id: string;
  partner_user_email: string;
  partner_status: SharingStatus;
  partner_enabled_at: Date | null;
  partner_paused_at: Date | null;
  partner_revoked_at: Date | null;
  partner_updated_at: Date;
};

const pendingInvitationStatuses = ['pending'] as const;
const invitationTtlHours = 72;

type PairingServiceHooks = {
  publishSharingState?: (state: SharingStateResponse) => void | Promise<void>;
};

export class PairingError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

export class PairingService {
  constructor(
    private readonly pool: Pool,
    private readonly hooks: PairingServiceHooks = {},
  ) {}

  async createInvitation(
    inviterUserId: string,
    inviteeEmail: string,
  ): Promise<CreatePairingInvitationResponse> {
    return this.withTransaction(async (client) => {
      await expireStaleInvitations(client);

      const inviter = await findUserById(client, inviterUserId);

      if (!inviter) {
        throw new PairingError(401, 'Authentication required.');
      }

      const normalizedInviteeEmail = normalizeEmail(inviteeEmail);

      if (inviter.email === normalizedInviteeEmail) {
        throw new PairingError(400, 'You cannot invite yourself.');
      }

      const invitee = await findUserByEmail(client, normalizedInviteeEmail);

      if (!invitee) {
        throw new PairingError(404, 'No user found with this email.');
      }

      if (await findActivePairingSummary(client, inviterUserId)) {
        throw new PairingError(
          409,
          'You already have an active partner and cannot send another invitation.',
        );
      }

      if (await findActivePairingSummary(client, invitee.id)) {
        throw new PairingError(
          409,
          'This user already has an active partner and cannot be invited.',
        );
      }

      const existingInvitation = await findPendingInvitationBetweenUsers(
        client,
        inviterUserId,
        invitee.id,
      );

      if (existingInvitation) {
        throw new PairingError(
          409,
          'An active invitation already exists between you and this user.',
        );
      }

      const now = new Date();
      const invitationId = randomUUID();
      const expiresAt = new Date(
        now.getTime() + invitationTtlHours * 60 * 60 * 1000,
      );

      await client.query(
        `
          INSERT INTO pairing_invitations (
            id,
            inviter_user_id,
            invitee_user_id,
            status,
            expires_at,
            created_at,
            responded_at
          )
          VALUES ($1, $2, $3, 'pending', $4, $5, NULL)
        `,
        [invitationId, inviter.id, invitee.id, expiresAt, now],
      );

      return {
        invitation: {
          id: invitationId,
          inviter: inviter,
          invitee: invitee,
          status: 'pending',
          expiresAt: expiresAt.toISOString(),
          createdAt: now.toISOString(),
          respondedAt: null,
        },
      };
    });
  }

  async listInvitations(userId: string): Promise<PairingInvitationListResponse> {
    return this.withTransaction(async (client) => {
      await expireStaleInvitations(client);

      const incomingResult = await client.query<InvitationRow>(
        `
          SELECT
            i.id AS invitation_id,
            inviter.id AS inviter_user_id,
            inviter.email AS inviter_email,
            invitee.id AS invitee_user_id,
            invitee.email AS invitee_email,
            i.status AS status,
            i.expires_at AS expires_at,
            i.created_at AS created_at,
            i.responded_at AS responded_at
          FROM pairing_invitations i
          INNER JOIN users inviter ON inviter.id = i.inviter_user_id
          INNER JOIN users invitee ON invitee.id = i.invitee_user_id
          WHERE i.invitee_user_id = $1
            AND i.status = 'pending'
            AND i.expires_at > NOW()
          ORDER BY i.created_at DESC
        `,
        [userId],
      );

      const outgoingResult = await client.query<InvitationRow>(
        `
          SELECT
            i.id AS invitation_id,
            inviter.id AS inviter_user_id,
            inviter.email AS inviter_email,
            invitee.id AS invitee_user_id,
            invitee.email AS invitee_email,
            i.status AS status,
            i.expires_at AS expires_at,
            i.created_at AS created_at,
            i.responded_at AS responded_at
          FROM pairing_invitations i
          INNER JOIN users inviter ON inviter.id = i.inviter_user_id
          INNER JOIN users invitee ON invitee.id = i.invitee_user_id
          WHERE i.inviter_user_id = $1
            AND i.status = 'pending'
            AND i.expires_at > NOW()
          ORDER BY i.created_at DESC
        `,
        [userId],
      );

      return {
        incoming: incomingResult.rows.map(toInvitationSummary),
        outgoing: outgoingResult.rows.map(toInvitationSummary),
      };
    });
  }

  async getInvitation(
    userId: string,
    invitationId: string,
  ): Promise<PairingInvitationResponse> {
    return this.withTransaction(async (client) => {
      await expireStaleInvitations(client);
      const invitation = await findInvitationById(client, invitationId);

      if (!invitation) {
        throw new PairingError(404, 'Invitation not found.');
      }

      if (
        invitation.inviter_user_id !== userId &&
        invitation.invitee_user_id !== userId
      ) {
        throw new PairingError(403, 'You cannot access this invitation.');
      }

      return {
        invitation: toInvitationSummary(invitation),
      };
    });
  }

  async acceptInvitation(
    userId: string,
    invitationId: string,
  ): Promise<AcceptPairingInvitationResponse> {
    const client = await this.pool.connect();
    let committed = false;

    try {
      await client.query('BEGIN');
      await expireStaleInvitations(client);

      const invitation = await findInvitationById(client, invitationId, true);

      if (!invitation) {
        throw new PairingError(404, 'Invitation not found.');
      }

      if (invitation.invitee_user_id !== userId) {
        throw new PairingError(403, 'You can only accept your own invitations.');
      }

      const inviteePairing = await findActivePairingSummary(client, userId);

      if (
        inviteePairing &&
        invitation.status !== 'accepted' &&
        invitation.status !== 'expired'
      ) {
        if (invitation.status === 'pending') {
          await markInvitationStatus(
            client,
            invitation.invitation_id,
            'invalidated',
          );
          await client.query('COMMIT');
          committed = true;
        }

        throw new PairingError(
          409,
          'You already have an active partner and cannot accept another invitation.',
        );
      }

      if (invitation.status !== 'pending') {
        throw invalidInvitationStatusError(invitation.status);
      }

      if (invitation.expires_at.getTime() <= Date.now()) {
        await markInvitationStatus(client, invitation.invitation_id, 'expired');
        await client.query('COMMIT');
        committed = true;
        throw new PairingError(409, 'Invitation has expired.');
      }

      const inviterPairing = await findActivePairingSummary(
        client,
        invitation.inviter_user_id,
      );

      if (inviterPairing) {
        await markInvitationStatus(
          client,
          invitation.invitation_id,
          'invalidated',
        );
        await client.query('COMMIT');
        committed = true;
        throw new PairingError(
          409,
          'Invitation is no longer valid because one of you already has an active partner.',
        );
      }

      const pairingId = randomUUID();
      const now = new Date();

      try {
        await client.query(
          `
            INSERT INTO pairings (id, created_at)
            VALUES ($1, $2)
          `,
          [pairingId, now],
        );

        await client.query(
          `
            INSERT INTO pairing_members (pairing_id, user_id)
            VALUES ($1, $2), ($1, $3)
          `,
          [pairingId, invitation.inviter_user_id, invitation.invitee_user_id],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          await markInvitationStatus(
            client,
            invitation.invitation_id,
            'invalidated',
          );
          await client.query('COMMIT');
          committed = true;
          throw new PairingError(
            409,
            'Invitation is no longer valid because one of you already has an active partner.',
          );
        }

        throw error;
      }

      await client.query(
        `
          INSERT INTO sharing_consents (
            pairing_id,
            user_id,
            status,
            enabled_at,
            paused_at,
            revoked_at,
            created_at,
            updated_at
          )
          VALUES
            ($1, $2, 'disabled', NULL, NULL, NULL, $4, $4),
            ($1, $3, 'disabled', NULL, NULL, NULL, $4, $4)
        `,
        [
          pairingId,
          invitation.inviter_user_id,
          invitation.invitee_user_id,
          now,
        ],
      );

      await markInvitationStatus(client, invitation.invitation_id, 'accepted', now);

      await client.query(
        `
          UPDATE pairing_invitations
          SET status = 'invalidated',
              responded_at = COALESCE(responded_at, $2)
          WHERE id <> $1
            AND status = 'pending'
            AND (
              inviter_user_id IN ($3, $4)
              OR invitee_user_id IN ($3, $4)
            )
        `,
        [
          invitation.invitation_id,
          now,
          invitation.inviter_user_id,
          invitation.invitee_user_id,
        ],
      );

      const pairing = await findActivePairingSummary(client, userId);
      const acceptedInvitation = await findInvitationById(
        client,
        invitation.invitation_id,
      );

      if (!pairing || !acceptedInvitation) {
        throw new Error('Pairing acceptance did not persist correctly.');
      }

      const response = {
        pairing,
        invitation: toInvitationSummary(acceptedInvitation),
      };

      await client.query('COMMIT');
      committed = true;
      return response;
    } catch (error) {
      if (!committed) {
        await client.query('ROLLBACK');
      }

      throw error;
    } finally {
      client.release();
    }
  }

  async getActivePairing(userId: string): Promise<PairingActiveResponse> {
    return {
      pairing: await findActivePairingSummary(this.pool, userId),
    };
  }

  async getSharingState(userId: string): Promise<SharingStateResponse> {
    const context = await requireSharingContext(this.pool, userId);
    return toSharingStateResponse(context);
  }

  async enableSharing(userId: string): Promise<SharingStateResponse> {
    const state = await this.updateSharingState(userId, 'enabled');
    this.publishSharingState(state);
    return state;
  }

  async pauseSharing(userId: string): Promise<SharingStateResponse> {
    const state = await this.updateSharingState(userId, 'paused');
    this.publishSharingState(state);
    return state;
  }

  async revokeSharing(userId: string): Promise<SharingStateResponse> {
    const state = await this.updateSharingState(userId, 'revoked');
    this.publishSharingState(state);
    return state;
  }

  private async updateSharingState(
    userId: string,
    nextStatus: Extract<SharingStatus, 'enabled' | 'paused' | 'revoked'>,
  ): Promise<SharingStateResponse> {
    return this.withTransaction(async (client) => {
      const context = await requireSharingContext(client, userId);
      const now = new Date();

      if (nextStatus === 'paused' && context.self_status !== 'enabled') {
        throw new PairingError(
          409,
          'Sharing must be enabled before it can be paused.',
        );
      }

      await client.query(
        `
          UPDATE sharing_consents
          SET status = $3,
              enabled_at = $4,
              paused_at = $5,
              revoked_at = $6,
              updated_at = $7
          WHERE pairing_id = $1
            AND user_id = $2
        `,
        [
          context.pairing_id,
          userId,
          nextStatus,
          nextStatus === 'enabled' ? now : nextStatus === 'paused'
            ? context.self_enabled_at
            : null,
          nextStatus === 'paused' ? now : null,
          nextStatus === 'revoked' ? now : null,
          now,
        ],
      );

      return toSharingStateResponse(
        await requireSharingContext(client, userId),
      );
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

  private publishSharingState(state: SharingStateResponse) {
    void Promise.resolve(this.hooks.publishSharingState?.(state)).catch(() => undefined);
  }
}

export async function findActivePairingSummary(
  queryable: Queryable,
  userId: string,
): Promise<ActivePairingSummary | null> {
  const result = await queryable.query<PairingSummaryRow>(
    `
      SELECT
        p.id AS pairing_id,
        p.created_at AS pairing_created_at,
        partner.id AS partner_id,
        partner.email AS partner_email
      FROM pairing_members self_member
      INNER JOIN pairings p ON p.id = self_member.pairing_id
      INNER JOIN pairing_members partner_member
        ON partner_member.pairing_id = p.id
       AND partner_member.user_id <> self_member.user_id
      INNER JOIN users partner ON partner.id = partner_member.user_id
      WHERE self_member.user_id = $1
    `,
    [userId],
  );

  const row = result.rows[0];

  if (!row) {
    return null;
  }

  return {
    id: row.pairing_id,
    partner: {
      id: row.partner_id,
      email: row.partner_email,
    },
    createdAt: row.pairing_created_at.toISOString(),
  };
}

export async function requireSharingContext(
  queryable: Queryable,
  userId: string,
): Promise<SharingContextRow> {
  const result = await queryable.query<SharingContextRow>(
    `
      SELECT
        p.id AS pairing_id,
        p.created_at AS pairing_created_at,
        self_user.id AS self_user_id,
        self_user.email AS self_user_email,
        self_consent.status AS self_status,
        self_consent.enabled_at AS self_enabled_at,
        self_consent.paused_at AS self_paused_at,
        self_consent.revoked_at AS self_revoked_at,
        self_consent.updated_at AS self_updated_at,
        partner_user.id AS partner_user_id,
        partner_user.email AS partner_user_email,
        partner_consent.status AS partner_status,
        partner_consent.enabled_at AS partner_enabled_at,
        partner_consent.paused_at AS partner_paused_at,
        partner_consent.revoked_at AS partner_revoked_at,
        partner_consent.updated_at AS partner_updated_at
      FROM pairing_members self_member
      INNER JOIN pairings p ON p.id = self_member.pairing_id
      INNER JOIN pairing_members partner_member
        ON partner_member.pairing_id = p.id
       AND partner_member.user_id <> self_member.user_id
      INNER JOIN users self_user ON self_user.id = self_member.user_id
      INNER JOIN users partner_user ON partner_user.id = partner_member.user_id
      INNER JOIN sharing_consents self_consent
        ON self_consent.pairing_id = p.id
       AND self_consent.user_id = self_member.user_id
      INNER JOIN sharing_consents partner_consent
        ON partner_consent.pairing_id = p.id
       AND partner_consent.user_id = partner_member.user_id
      WHERE self_member.user_id = $1
    `,
    [userId],
  );

  const context = result.rows[0];

  if (!context) {
    throw new PairingError(
      409,
      'Complete pairing before managing sharing.',
    );
  }

  return context;
}

async function findUserById(queryable: Queryable, userId: string) {
  const result = await queryable.query<UserRow>(
    `
      SELECT id, email
      FROM users
      WHERE id = $1
    `,
    [userId],
  );

  return result.rows[0] ?? null;
}

async function findUserByEmail(queryable: Queryable, email: string) {
  const result = await queryable.query<UserRow>(
    `
      SELECT id, email
      FROM users
      WHERE email = $1
    `,
    [email],
  );

  return result.rows[0] ?? null;
}

async function findPendingInvitationBetweenUsers(
  queryable: Queryable,
  firstUserId: string,
  secondUserId: string,
) {
  const result = await queryable.query<InvitationRow>(
    `
      SELECT
        i.id AS invitation_id,
        inviter.id AS inviter_user_id,
        inviter.email AS inviter_email,
        invitee.id AS invitee_user_id,
        invitee.email AS invitee_email,
        i.status AS status,
        i.expires_at AS expires_at,
        i.created_at AS created_at,
        i.responded_at AS responded_at
      FROM pairing_invitations i
      INNER JOIN users inviter ON inviter.id = i.inviter_user_id
      INNER JOIN users invitee ON invitee.id = i.invitee_user_id
      WHERE i.status = ANY($3)
        AND i.expires_at > NOW()
        AND (
          (i.inviter_user_id = $1 AND i.invitee_user_id = $2)
          OR (i.inviter_user_id = $2 AND i.invitee_user_id = $1)
        )
      ORDER BY i.created_at DESC
      LIMIT 1
    `,
    [firstUserId, secondUserId, pendingInvitationStatuses],
  );

  return result.rows[0] ?? null;
}

async function findInvitationById(
  queryable: Queryable,
  invitationId: string,
  forUpdate = false,
) {
  const result = await queryable.query<InvitationRow>(
    `
      SELECT
        i.id AS invitation_id,
        inviter.id AS inviter_user_id,
        inviter.email AS inviter_email,
        invitee.id AS invitee_user_id,
        invitee.email AS invitee_email,
        i.status AS status,
        i.expires_at AS expires_at,
        i.created_at AS created_at,
        i.responded_at AS responded_at
      FROM pairing_invitations i
      INNER JOIN users inviter ON inviter.id = i.inviter_user_id
      INNER JOIN users invitee ON invitee.id = i.invitee_user_id
      WHERE i.id = $1
      ${forUpdate ? 'FOR UPDATE' : ''}
    `,
    [invitationId],
  );

  return result.rows[0] ?? null;
}

async function expireStaleInvitations(queryable: Queryable) {
  await queryable.query(
    `
      UPDATE pairing_invitations
      SET status = 'expired',
          responded_at = COALESCE(responded_at, NOW())
      WHERE status = 'pending'
        AND expires_at <= NOW()
    `,
  );
}

async function markInvitationStatus(
  queryable: Queryable,
  invitationId: string,
  status: Exclude<PairingInvitationStatus, 'pending'>,
  respondedAt = new Date(),
) {
  await queryable.query(
    `
      UPDATE pairing_invitations
      SET status = $2,
          responded_at = $3
      WHERE id = $1
    `,
    [invitationId, status, respondedAt],
  );
}

function toInvitationSummary(row: InvitationRow): PairingInvitationSummary {
  return {
    id: row.invitation_id,
    inviter: {
      id: row.inviter_user_id,
      email: row.inviter_email,
    },
    invitee: {
      id: row.invitee_user_id,
      email: row.invitee_email,
    },
    status: row.status,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
    respondedAt: row.responded_at?.toISOString() ?? null,
  };
}

function toSharingStateResponse(context: SharingContextRow): SharingStateResponse {
  return {
    pairing: {
      id: context.pairing_id,
      partner: {
        id: context.partner_user_id,
        email: context.partner_user_email,
      },
      createdAt: context.pairing_created_at.toISOString(),
    },
    self: {
      user: {
        id: context.self_user_id,
        email: context.self_user_email,
      },
      status: context.self_status,
      enabledAt: context.self_enabled_at?.toISOString() ?? null,
      pausedAt: context.self_paused_at?.toISOString() ?? null,
      revokedAt: context.self_revoked_at?.toISOString() ?? null,
      updatedAt: context.self_updated_at.toISOString(),
    },
    partner: {
      user: {
        id: context.partner_user_id,
        email: context.partner_user_email,
      },
      status: context.partner_status,
      enabledAt: context.partner_enabled_at?.toISOString() ?? null,
      pausedAt: context.partner_paused_at?.toISOString() ?? null,
      revokedAt: context.partner_revoked_at?.toISOString() ?? null,
      updatedAt: context.partner_updated_at.toISOString(),
    },
  };
}

function invalidInvitationStatusError(status: PairingInvitationStatus) {
  if (status === 'accepted') {
    return new PairingError(409, 'Invitation has already been used.');
  }

  if (status === 'expired') {
    return new PairingError(409, 'Invitation has expired.');
  }

  return new PairingError(409, 'Invitation is no longer valid.');
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function isUniqueViolation(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  );
}
