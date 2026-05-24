import type {
  FastifyInstance,
} from 'fastify';
import type { AuthService, AuthPlatform } from './service.js';
import {
  authCredentialsRequestSchema,
  authErrorResponseSchema,
  authSessionStateSchema,
  authSuccessResponseSchema,
  refreshSessionRequestSchema,
} from './schemas.js';
import { requireSession, sendAuthError } from './http.js';

type CredentialsBody = {
  email: string;
  password: string;
  deviceId: string;
  platform: AuthPlatform;
  deviceLabel: string;
};

type RefreshBody = {
  refreshToken: string;
};

export async function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
) {
  app.post<{ Body: CredentialsBody }>('/auth/register', {
    schema: {
      body: authCredentialsRequestSchema,
      response: {
        201: authSuccessResponseSchema,
        400: authErrorResponseSchema,
        409: authErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const response = await authService.register(request.body);
      reply.code(201);
      return response;
    } catch (error) {
      return sendAuthError(reply, error);
    }
  });

  app.post<{ Body: CredentialsBody }>('/auth/login', {
    schema: {
      body: authCredentialsRequestSchema,
      response: {
        200: authSuccessResponseSchema,
        400: authErrorResponseSchema,
        401: authErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      return await authService.login(request.body);
    } catch (error) {
      return sendAuthError(reply, error);
    }
  });

  app.post<{ Body: RefreshBody }>('/auth/refresh', {
    schema: {
      body: refreshSessionRequestSchema,
      response: {
        200: authSuccessResponseSchema,
        400: authErrorResponseSchema,
        401: authErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      return await authService.refresh(request.body.refreshToken);
    } catch (error) {
      return sendAuthError(reply, error);
    }
  });

  app.get('/auth/session/me', {
    schema: {
      response: {
        200: authSessionStateSchema,
        401: authErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      return session;
    } catch (error) {
      return sendAuthError(reply, error);
    }
  });

  app.post('/auth/logout', {
    schema: {
      response: {
        204: { type: 'null' },
        401: authErrorResponseSchema,
      },
    },
  }, async (request, reply) => {
    try {
      const session = await requireSession(request, authService);
      await authService.logout(session.session.id);
      reply.code(204);
      return null;
    } catch (error) {
      return sendAuthError(reply, error);
    }
  });
}
