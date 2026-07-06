import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type {
  LocationPlaceKind,
  UploadLocationSampleRequest,
} from '@baby/shared';
import { authErrorResponseSchema } from '../auth/schemas.js';
import { AuthError, type AuthService } from '../auth/service.js';
import { requireSession, sendAuthError } from '../auth/http.js';
import { PairingError } from '../pairing/service.js';
import { LocationServiceError } from './amap.js';
import { LocationRealtimeHub } from './realtime.js';
import {
  createLocationPlaceRequestSchema,
  latestPartnerLocationResponseSchema,
  locationPlaceParamsSchema,
  locationPlaceResponseSchema,
  locationPlacesResponseSchema,
  locationReminderEventsResponseSchema,
  locationReverseGeocodeQuerySchema,
  locationReverseGeocodeResponseSchema,
  partnerLocationHistoryResponseSchema,
  updateLocationPlaceRequestSchema,
  uploadLocationSampleRequestSchema,
  uploadLocationSampleResponseSchema,
} from './schemas.js';
import { LocationService } from './service.js';

type UploadLocationBody = UploadLocationSampleRequest;

type CreateLocationPlaceBody = {
  label: string;
  kind: LocationPlaceKind;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  arrivalReminderEnabled: boolean;
  departureReminderEnabled: boolean;
};

type UpdateLocationPlaceBody = Partial<CreateLocationPlaceBody>;

type LocationPlaceParams = {
  placeId: string;
};

type LocationReverseGeocodeQuery = {
  latitude: number;
  longitude: number;
};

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

  app.post<{ Body: CreateLocationPlaceBody }>('/location/places', {
    schema: {
      body: createLocationPlaceRequestSchema,
      response: {
        201: locationPlaceResponseSchema,
        400: errorResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      const response = await locationService.createPlace(
        session.user.id,
        request.body,
      );
      reply.code(201);
      return response;
    } catch (error) {
      return sendLocationError(reply, error);
    }
  });

  app.get('/location/places', {
    schema: {
      response: {
        200: locationPlacesResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await locationService.listPlaces(session.user.id);
    } catch (error) {
      return sendLocationError(reply, error);
    }
  });

  app.patch<{ Params: LocationPlaceParams; Body: UpdateLocationPlaceBody }>(
    '/location/places/:placeId',
    {
      schema: {
        params: locationPlaceParamsSchema,
        body: updateLocationPlaceRequestSchema,
        response: {
          200: locationPlaceResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await locationService.updatePlace(
          session.user.id,
          request.params.placeId,
          request.body,
        );
      } catch (error) {
        return sendLocationError(reply, error);
      }
    },
  );

  app.post<{ Params: LocationPlaceParams }>(
    '/location/places/:placeId/pause',
    {
      schema: {
        params: locationPlaceParamsSchema,
        response: {
          200: locationPlaceResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await locationService.pausePlace(
          session.user.id,
          request.params.placeId,
        );
      } catch (error) {
        return sendLocationError(reply, error);
      }
    },
  );

  app.post<{ Params: LocationPlaceParams }>(
    '/location/places/:placeId/resume',
    {
      schema: {
        params: locationPlaceParamsSchema,
        response: {
          200: locationPlaceResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await locationService.resumePlace(
          session.user.id,
          request.params.placeId,
        );
      } catch (error) {
        return sendLocationError(reply, error);
      }
    },
  );

  app.delete<{ Params: LocationPlaceParams }>(
    '/location/places/:placeId',
    {
      schema: {
        params: locationPlaceParamsSchema,
        response: {
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        await locationService.deletePlace(session.user.id, request.params.placeId);
        reply.code(204);
        return reply.send();
      } catch (error) {
        return sendLocationError(reply, error);
      }
    },
  );

  app.get('/location/reminders', {
    schema: {
      response: {
        200: locationReminderEventsResponseSchema,
        401: errorResponseSchema,
        409: errorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return await locationService.listReminderEvents(session.user.id);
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

  app.get<{ Querystring: LocationReverseGeocodeQuery }>(
    '/location/reverse-geocode',
    {
      schema: {
        querystring: locationReverseGeocodeQuerySchema,
        response: {
          200: locationReverseGeocodeResponseSchema,
          400: errorResponseSchema,
          401: errorResponseSchema,
          409: errorResponseSchema,
          502: errorResponseSchema,
          503: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      try {
        const session = await requireSession(request, authService);
        return await locationService.reverseGeocodeLocation(
          session.user.id,
          request.query.latitude,
          request.query.longitude,
        );
      } catch (error) {
        return sendLocationError(reply, error);
      }
    },
  );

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
  if (error instanceof PairingError || error instanceof LocationServiceError) {
    reply.code(error.statusCode);
    return {
      message: error.message,
    };
  }

  return sendAuthError(reply, error);
}
