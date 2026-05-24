import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  acceptPairingInvitationResponseSchema,
  createPairingInvitationRequestSchema,
  createPairingInvitationResponseSchema,
  pairingActiveResponseSchema,
  pairingInvitationListResponseSchema,
  pairingInvitationResponseSchema,
  sharingStateResponseSchema,
} from './schemas.js';
import { authErrorResponseSchema } from '../auth/schemas.js';
import { requireSession, sendAuthError } from '../auth/http.js';
import { PairingError, PairingService } from './service.js';

type CreateInvitationBody = {
  inviteeEmail: string;
};

type AcceptInvitationParams = {
  invitationId: string;
};

const invitationIdParamsSchema = {
  type: 'object',
  required: ['invitationId'],
  properties: {
    invitationId: {
      type: 'string',
      minLength: 1,
    },
  },
} as const;

const errorResponseSchema = authErrorResponseSchema;

export async function registerPairingRoutes(
  app: FastifyInstance,
  authService: Parameters<typeof requireSession>[1],
  pairingService: PairingService,
) {
  app.get('/pairing/invitations', {
    schema: {
      response: {
        200: pairingInvitationListResponseSchema,
        401: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.listInvitations(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.post<{ Body: CreateInvitationBody }>('/pairing/invitations', {
    schema: {
      body: createPairingInvitationRequestSchema,
      response: {
        201: createPairingInvitationResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      const response = await pairingService.createInvitation(
        session.user.id,
        request.body.inviteeEmail,
      );
      reply.code(201);
      return response;
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.post<{ Params: AcceptInvitationParams }>(
    '/pairing/invitations/:invitationId/accept',
    {
      schema: {
        params: invitationIdParamsSchema,
        response: {
          200: acceptPairingInvitationResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await pairingService.acceptInvitation(
          session.user.id,
          request.params.invitationId,
        );
      } catch (error) {
        return sendApiError(reply, error);
      }
    },
  );

  app.get<{ Params: AcceptInvitationParams }>(
    '/pairing/invitations/:invitationId',
    {
      schema: {
        params: invitationIdParamsSchema,
        response: {
          200: pairingInvitationResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          404: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await pairingService.getInvitation(
          session.user.id,
          request.params.invitationId,
        );
      } catch (error) {
        return sendApiError(reply, error);
      }
    },
  );

  app.get('/pairing/active', {
    schema: {
      response: {
        200: pairingActiveResponseSchema,
        401: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.getActivePairing(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.get('/sharing/state', {
    schema: {
      response: {
        200: sharingStateResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.getSharingState(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.post('/sharing/enable', {
    schema: {
      response: {
        200: sharingStateResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.enableSharing(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.post('/sharing/pause', {
    schema: {
      response: {
        200: sharingStateResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.pauseSharing(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });

  app.post('/sharing/revoke', {
    schema: {
      response: {
        200: sharingStateResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await pairingService.revokeSharing(session.user.id);
    } catch (error) {
      return sendApiError(reply, error);
    }
  });
}

function sendApiError(reply: FastifyReply, error: unknown) {
  if (error instanceof PairingError) {
    reply.code(error.statusCode);
    return {
      message: error.message,
    };
  }

  return sendAuthError(reply, error);
}
