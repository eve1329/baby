import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import type {
  AcceptPairingInvitationResponse,
  AuthSessionState,
  AuthSuccessResponse,
  CreatePairingInvitationResponse,
  PairingActiveResponse,
  PairingInvitationListResponse,
  PairingInvitationResponse,
  SharingStateResponse,
} from '@baby/shared';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const testTokenSecret = 'test-pairing-secret';
const databaseUrl = resolveTestDatabaseUrl(testTokenSecret);
const defaultPassword = '***********!';

type Credentials = {
  email: string;
  password?: string;
  deviceId: string;
  platform: 'ios' | 'android';
  deviceLabel: string;
};

describe('pairing and sharing flows', () => {
  let app: FastifyInstance;
  let pool: Pool;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: databaseUrl,
    });

    runDatabaseInitialization(databaseUrl);

    app = buildApp({
      databaseUrl,
      tokenSecret: testTokenSecret,
    });

    await app.ready();
  });

  beforeEach(async () => {
    await pool.query(`
      TRUNCATE TABLE
        sharing_consents,
        pairing_members,
        pairings,
        pairing_invitations,
        sessions,
        devices,
        users
      CASCADE
    `);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('creates an invitation, keeps both users unpaired, and exposes pending state to both sides', async () => {
    const userA = await register(app, {
      email: 'alpha@example.com',
      deviceId: 'alpha-ios',
      platform: 'ios',
      deviceLabel: 'Alpha iPhone',
    });
    const userB = await register(app, {
      email: 'bravo@example.com',
      deviceId: 'bravo-android',
      platform: 'android',
      deviceLabel: 'Bravo Pixel',
    });

    const invite = await app.inject({
      method: 'POST',
      url: '/pairing/invitations',
      headers: bearer(userA.accessToken),
      payload: {
        inviteeEmail: userB.user.email,
      },
    });

    expect(invite.statusCode).toBe(201);

    const invitePayload = invite.json<CreatePairingInvitationResponse>();
    expect(invitePayload.invitation.status).toBe('pending');
    expect(invitePayload.invitation.inviter.email).toBe(userA.user.email);
    expect(invitePayload.invitation.invitee.email).toBe(userB.user.email);

    const outgoing = await app.inject({
      method: 'GET',
      url: '/pairing/invitations',
      headers: bearer(userA.accessToken),
    });
    const incoming = await app.inject({
      method: 'GET',
      url: '/pairing/invitations',
      headers: bearer(userB.accessToken),
    });

    expect(outgoing.statusCode).toBe(200);
    expect(incoming.statusCode).toBe(200);

    const outgoingPayload = outgoing.json<PairingInvitationListResponse>();
    const incomingPayload = incoming.json<PairingInvitationListResponse>();

    expect(outgoingPayload.outgoing).toHaveLength(1);
    expect(incomingPayload.incoming).toHaveLength(1);
    expect(outgoingPayload.outgoing[0]?.id).toBe(invitePayload.invitation.id);
    expect(incomingPayload.incoming[0]?.id).toBe(invitePayload.invitation.id);

    const activeA = await getActivePairing(app, userA.accessToken);
    const activeB = await getActivePairing(app, userB.accessToken);

    expect(activeA).toEqual({ pairing: null });
    expect(activeB).toEqual({ pairing: null });

    const meA = await getSession(app, userA.accessToken);
    const meB = await getSession(app, userB.accessToken);

    expect(meA.pairing).toBeNull();
    expect(meB.pairing).toBeNull();
  });

  it('accepts a valid invitation, creates one active pairing, and keeps sharing disabled by default', async () => {
    const userA = await register(app, {
      email: 'accept-alpha@example.com',
      deviceId: 'accept-alpha',
      platform: 'ios',
      deviceLabel: 'Accept Alpha',
    });
    const userB = await register(app, {
      email: 'accept-bravo@example.com',
      deviceId: 'accept-bravo',
      platform: 'android',
      deviceLabel: 'Accept Bravo',
    });

    const invitation = await createInvitation(app, userA.accessToken, userB.user.email);

    const accept = await app.inject({
      method: 'POST',
      url: `/pairing/invitations/${invitation.invitation.id}/accept`,
      headers: bearer(userB.accessToken),
    });

    expect(accept.statusCode).toBe(200);

    const accepted = accept.json<AcceptPairingInvitationResponse>();
    expect(accepted.invitation.status).toBe('accepted');
    expect(accepted.pairing.partner.email).toBe(userA.user.email);

    const activeA = await getActivePairing(app, userA.accessToken);
    const activeB = await getActivePairing(app, userB.accessToken);

    expect(activeA.pairing?.partner.email).toBe(userB.user.email);
    expect(activeB.pairing?.partner.email).toBe(userA.user.email);
    expect(activeA.pairing?.id).toBe(activeB.pairing?.id);

    const meA = await getSession(app, userA.accessToken);
    const meB = await getSession(app, userB.accessToken);

    expect(meA.pairing?.partner.email).toBe(userB.user.email);
    expect(meB.pairing?.partner.email).toBe(userA.user.email);

    const sharingA = await getSharingState(app, userA.accessToken);
    const sharingB = await getSharingState(app, userB.accessToken);

    expect(sharingA.self.status).toBe('disabled');
    expect(sharingA.partner.status).toBe('disabled');
    expect(sharingB.self.status).toBe('disabled');
    expect(sharingB.partner.status).toBe('disabled');
  });

  it('blocks a user with an active partner from creating another invitation and preserves the current pairing', async () => {
    const userA = await register(app, {
      email: 'active-alpha@example.com',
      deviceId: 'active-alpha',
      platform: 'ios',
      deviceLabel: 'Active Alpha',
    });
    const userB = await register(app, {
      email: 'active-bravo@example.com',
      deviceId: 'active-bravo',
      platform: 'android',
      deviceLabel: 'Active Bravo',
    });
    const userC = await register(app, {
      email: 'active-charlie@example.com',
      deviceId: 'active-charlie',
      platform: 'ios',
      deviceLabel: 'Active Charlie',
    });

    const invitation = await createInvitation(app, userA.accessToken, userB.user.email);
    await acceptInvitation(app, userB.accessToken, invitation.invitation.id);

    const blocked = await app.inject({
      method: 'POST',
      url: '/pairing/invitations',
      headers: bearer(userA.accessToken),
      payload: {
        inviteeEmail: userC.user.email,
      },
    });

    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toEqual({
      message:
        'You already have an active partner and cannot send another invitation.',
    });

    const activeA = await getActivePairing(app, userA.accessToken);
    expect(activeA.pairing?.partner.email).toBe(userB.user.email);

    const invitations = await app.inject({
      method: 'GET',
      url: '/pairing/invitations',
      headers: bearer(userC.accessToken),
    });

    expect(invitations.json<PairingInvitationListResponse>().incoming).toHaveLength(0);
  });

  it('blocks a user with an active partner from accepting a new invitation and invalidates the stale invite', async () => {
    const userA = await register(app, {
      email: 'block-alpha@example.com',
      deviceId: 'block-alpha',
      platform: 'ios',
      deviceLabel: 'Block Alpha',
    });
    const userB = await register(app, {
      email: 'block-bravo@example.com',
      deviceId: 'block-bravo',
      platform: 'android',
      deviceLabel: 'Block Bravo',
    });
    const userC = await register(app, {
      email: 'block-charlie@example.com',
      deviceId: 'block-charlie',
      platform: 'ios',
      deviceLabel: 'Block Charlie',
    });

    const invitationAB = await createInvitation(app, userA.accessToken, userB.user.email);
    const invitationCB = await createInvitation(app, userC.accessToken, userB.user.email);
    await acceptInvitation(app, userB.accessToken, invitationAB.invitation.id);

    const blocked = await app.inject({
      method: 'POST',
      url: `/pairing/invitations/${invitationCB.invitation.id}/accept`,
      headers: bearer(userB.accessToken),
    });

    expect(blocked.statusCode).toBe(409);
    expect(blocked.json()).toEqual({
      message:
        'You already have an active partner and cannot accept another invitation.',
    });

    const activeB = await getActivePairing(app, userB.accessToken);
    expect(activeB.pairing?.partner.email).toBe(userA.user.email);

    const invitationStatus = await getInvitation(
      app,
      userB.accessToken,
      invitationCB.invitation.id,
    );
    expect(invitationStatus.invitation.status).toBe('invalidated');
  });

  it('rejects expired and already-used invitations without creating partial bindings', async () => {
    const userA = await register(app, {
      email: 'expired-alpha@example.com',
      deviceId: 'expired-alpha',
      platform: 'ios',
      deviceLabel: 'Expired Alpha',
    });
    const userB = await register(app, {
      email: 'expired-bravo@example.com',
      deviceId: 'expired-bravo',
      platform: 'android',
      deviceLabel: 'Expired Bravo',
    });
    const userC = await register(app, {
      email: 'expired-charlie@example.com',
      deviceId: 'expired-charlie',
      platform: 'ios',
      deviceLabel: 'Expired Charlie',
    });

    const expiredInvitation = await createInvitation(
      app,
      userA.accessToken,
      userB.user.email,
    );

    await pool.query(
      `
        UPDATE pairing_invitations
        SET expires_at = NOW() - INTERVAL '1 hour'
        WHERE id = $1
      `,
      [expiredInvitation.invitation.id],
    );

    const expiredResponse = await app.inject({
      method: 'POST',
      url: `/pairing/invitations/${expiredInvitation.invitation.id}/accept`,
      headers: bearer(userB.accessToken),
    });

    expect(expiredResponse.statusCode).toBe(409);
    expect(expiredResponse.json()).toEqual({
      message: 'Invitation has expired.',
    });

    const expiredStatus = await getInvitation(
      app,
      userB.accessToken,
      expiredInvitation.invitation.id,
    );
    expect(expiredStatus.invitation.status).toBe('expired');
    expect((await getActivePairing(app, userB.accessToken)).pairing).toBeNull();

    const acceptedInvitation = await createInvitation(
      app,
      userA.accessToken,
      userC.user.email,
    );
    await acceptInvitation(app, userC.accessToken, acceptedInvitation.invitation.id);

    const reused = await app.inject({
      method: 'POST',
      url: `/pairing/invitations/${acceptedInvitation.invitation.id}/accept`,
      headers: bearer(userC.accessToken),
    });

    expect(reused.statusCode).toBe(409);
    expect(reused.json()).toEqual({
      message: 'Invitation has already been used.',
    });
  });

  it('enables, pauses, and revokes sharing immediately while keeping pairing intact', async () => {
    const userA = await register(app, {
      email: 'share-alpha@example.com',
      deviceId: 'share-alpha',
      platform: 'ios',
      deviceLabel: 'Share Alpha',
    });
    const userB = await register(app, {
      email: 'share-bravo@example.com',
      deviceId: 'share-bravo',
      platform: 'android',
      deviceLabel: 'Share Bravo',
    });

    const invitation = await createInvitation(app, userA.accessToken, userB.user.email);
    await acceptInvitation(app, userB.accessToken, invitation.invitation.id);

    const enabled = await app.inject({
      method: 'POST',
      url: '/sharing/enable',
      headers: bearer(userA.accessToken),
    });
    expect(enabled.statusCode).toBe(200);
    const enabledPayload = enabled.json<SharingStateResponse>();
    expect(enabledPayload.self.status).toBe('enabled');
    expect(enabledPayload.partner.status).toBe('disabled');
    expect(enabledPayload.self.enabledAt).not.toBeNull();

    const paused = await app.inject({
      method: 'POST',
      url: '/sharing/pause',
      headers: bearer(userA.accessToken),
    });
    expect(paused.statusCode).toBe(200);
    const pausedPayload = paused.json<SharingStateResponse>();
    expect(pausedPayload.self.status).toBe('paused');
    expect(pausedPayload.self.pausedAt).not.toBeNull();

    const revoked = await app.inject({
      method: 'POST',
      url: '/sharing/revoke',
      headers: bearer(userA.accessToken),
    });
    expect(revoked.statusCode).toBe(200);
    const revokedPayload = revoked.json<SharingStateResponse>();
    expect(revokedPayload.self.status).toBe('revoked');
    expect(revokedPayload.self.revokedAt).not.toBeNull();
    expect(revokedPayload.pairing.partner.email).toBe(userB.user.email);

    const activeA = await getActivePairing(app, userA.accessToken);
    expect(activeA.pairing?.partner.email).toBe(userB.user.email);
  });

  it('accepts empty application/json bodies for accept and sharing state transitions', async () => {
    const userA = await register(app, {
      email: 'empty-body-alpha@example.com',
      deviceId: 'empty-body-alpha',
      platform: 'ios',
      deviceLabel: 'Empty Body Alpha',
    });
    const userB = await register(app, {
      email: 'empty-body-bravo@example.com',
      deviceId: 'empty-body-bravo',
      platform: 'android',
      deviceLabel: 'Empty Body Bravo',
    });

    const invitation = await createInvitation(app, userA.accessToken, userB.user.email);

    const accept = await app.inject({
      method: 'POST',
      url: `/pairing/invitations/${invitation.invitation.id}/accept`,
      headers: {
        ...bearer(userB.accessToken),
        'content-type': 'application/json',
      },
    });

    expect(accept.statusCode).toBe(200);

    const enable = await app.inject({
      method: 'POST',
      url: '/sharing/enable',
      headers: {
        ...bearer(userA.accessToken),
        'content-type': 'application/json',
      },
    });

    expect(enable.statusCode).toBe(200);
    expect(enable.json<SharingStateResponse>().self.status).toBe('enabled');

    const pause = await app.inject({
      method: 'POST',
      url: '/sharing/pause',
      headers: {
        ...bearer(userA.accessToken),
        'content-type': 'application/json',
      },
    });

    expect(pause.statusCode).toBe(200);
    expect(pause.json<SharingStateResponse>().self.status).toBe('paused');

    const revoke = await app.inject({
      method: 'POST',
      url: '/sharing/revoke',
      headers: {
        ...bearer(userA.accessToken),
        'content-type': 'application/json',
      },
    });

    expect(revoke.statusCode).toBe(200);
    expect(revoke.json<SharingStateResponse>().self.status).toBe('revoked');
  });
});

async function register(app: FastifyInstance, credentials: Credentials) {
  const response = await app.inject({
    method: 'POST',
    url: '/auth/register',
    payload: {
      ...credentials,
      password: credentials.password ?? defaultPassword,
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<AuthSuccessResponse>();
}

async function createInvitation(
  app: FastifyInstance,
  accessToken: string,
  inviteeEmail: string,
) {
  const response = await app.inject({
    method: 'POST',
    url: '/pairing/invitations',
    headers: bearer(accessToken),
    payload: {
      inviteeEmail,
    },
  });

  expect(response.statusCode).toBe(201);
  return response.json<CreatePairingInvitationResponse>();
}

async function acceptInvitation(
  app: FastifyInstance,
  accessToken: string,
  invitationId: string,
) {
  const response = await app.inject({
    method: 'POST',
    url: `/pairing/invitations/${invitationId}/accept`,
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<AcceptPairingInvitationResponse>();
}

async function getActivePairing(app: FastifyInstance, accessToken: string) {
  const response = await app.inject({
    method: 'GET',
    url: '/pairing/active',
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<PairingActiveResponse>();
}

async function getInvitation(
  app: FastifyInstance,
  accessToken: string,
  invitationId: string,
) {
  const response = await app.inject({
    method: 'GET',
    url: `/pairing/invitations/${invitationId}`,
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<PairingInvitationResponse>();
}

async function getSharingState(app: FastifyInstance, accessToken: string) {
  const response = await app.inject({
    method: 'GET',
    url: '/sharing/state',
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<SharingStateResponse>();
}

async function getSession(app: FastifyInstance, accessToken: string) {
  const response = await app.inject({
    method: 'GET',
    url: '/auth/session/me',
    headers: bearer(accessToken),
  });

  expect(response.statusCode).toBe(200);
  return response.json<AuthSessionState>();
}

function bearer(accessToken: string) {
  return {
    authorization: `Bearer ${accessToken}`,
    'x-request-id': randomUUID(),
  };
}
