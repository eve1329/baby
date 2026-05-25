import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { UploadLocationSampleRequest } from '@baby/shared';
import { authErrorResponseSchema } from '../auth/schemas.js';
import { AuthError, type AuthService } from '../auth/service.js';
import { requireSession, sendAuthError } from '../auth/http.js';
import { PairingError } from '../pairing/service.js';
import { LocationRealtimeHub } from './realtime.js';
import {
  latestPartnerLocationResponseSchema,
  partnerLocationHistoryResponseSchema,
  uploadLocationSampleRequestSchema,
  uploadLocationSampleResponseSchema,
} from './schemas.js';
import { LocationService } from './service.js';

type UploadLocationBody = UploadLocationSampleRequest;

const errorResponseSchema = authErrorResponseSchema;

export async function registerLocationRoutes(
  app: FastifyInstance,
  authService: AuthService,
  locationService: LocationService,
  realtimeHub: LocationRealtimeHub,
) {
  app.post<{ Body: UploadLocationBody }>('/location/upload', {
    schema: {
      body: uploadLocationSampleRequestSchema,
      response: {
        201: uploadLocationSampleResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      const response = await locationService.uploadLocationSample(
        session.user.id,
        request.body,
      );
      reply.code(201);
      return response;
    } catch (error) {
      return sendLocationError(reply, error);
    }
  });

  app.get('/location/latest', {
    schema: {
      response: {
        200: latestPartnerLocationResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await locationService.getLatestPartnerLocation(session.user.id);
    } catch (error) {
      return sendLocationError(reply, error);
    }
  });

  app.get('/location/history', {
    schema: {
      response: {
        200: partnerLocationHistoryResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await locationService.getPartnerLocationHistory(session.user.id);
    } catch (error) {
      return sendLocationError(reply, error);
    }
  });

  app.get('/location/stream', { websocket: true }, async (
    socket: { close: () => void },
    request,
  ) => {
    try {
      const session = await authenticateRealtimeRequest(request, authService);
      realtimeHub.register(
        session.user.id,
        socket as never as Parameters<LocationRealtimeHub['register']>[1],
      );
    } catch {
      socket.close();
    }
  });
}

async function authenticateRealtimeRequest(
  request: FastifyRequest,
  authService: AuthService,
) {
  const accessToken = readRealtimeAccessToken(request);

  if (!accessToken) {
    throw new AuthError(401, 'Authentication required.');
  }

  return authService.authenticate(accessToken);
}

function readRealtimeAccessToken(request: FastifyRequest) {
  const authorization = request.headers.authorization;

  if (authorization?.startsWith('Bearer ')) {
    const bearerToken = authorization.slice('Bearer '.length).trim();

    if (bearerToken) {
      return bearerToken;
    }
  }

  const url = new URL(request.url, 'http://localhost');
  return url.searchParams.get('accessToken')?.trim() ?? '';
}

function sendLocationError(reply: FastifyReply, error: unknown) {
  if (error instanceof PairingError) {
    reply.code(error.statusCode);
    return {
      message: error.message,
    };
  }

  return sendAuthError(reply, error);
}
