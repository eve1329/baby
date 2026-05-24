import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from 'fastify';
import type { AuthService, AuthPlatform } from './service.js';
import { AuthError } from './service.js';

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

const emailPattern = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';

const authSessionStateSchema = {
  type: 'object',
  required: ['user', 'session', 'pairing'],
  properties: {
    user: {
      type: 'object',
      required: ['id', 'email'],
      properties: {
        id: { type: 'string', minLength: 1 },
        email: { type: 'string', pattern: emailPattern },
      },
    },
    session: {
      type: 'object',
      required: ['id', 'deviceId', 'platform', 'deviceLabel'],
      properties: {
        id: { type: 'string', minLength: 1 },
        deviceId: { type: 'string', minLength: 1 },
        platform: {
          type: 'string',
          enum: ['ios', 'android'],
        },
        deviceLabel: { type: 'string', minLength: 1, maxLength: 120 },
      },
    },
    pairing: { type: 'null' },
  },
} as const;

const authSuccessSchema = {
  type: 'object',
  required: ['user', 'session', 'pairing', 'accessToken', 'refreshToken'],
  properties: {
    ...authSessionStateSchema.properties,
    accessToken: { type: 'string', minLength: 1 },
    refreshToken: { type: 'string', minLength: 1 },
  },
} as const;

const authErrorSchema = {
  type: 'object',
  required: ['message'],
  properties: {
    message: { type: 'string', minLength: 1 },
  },
} as const;

const credentialsSchema = {
  type: 'object',
  required: ['email', 'password', 'deviceId', 'platform', 'deviceLabel'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', pattern: emailPattern },
    password: { type: 'string', minLength: 8, maxLength: 256 },
    deviceId: { type: 'string', minLength: 1, maxLength: 200 },
    platform: {
      type: 'string',
      enum: ['ios', 'android'],
    },
    deviceLabel: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const;

const refreshSchema = {
  type: 'object',
  required: ['refreshToken'],
  additionalProperties: false,
  properties: {
    refreshToken: { type: 'string', minLength: 1 },
  },
} as const;

export async function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
) {
  app.post<{ Body: CredentialsBody }>('/auth/register', {
    schema: {
      body: credentialsSchema,
      response: {
        201: authSuccessSchema,
        400: authErrorSchema,
        409: authErrorSchema,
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
      body: credentialsSchema,
      response: {
        200: authSuccessSchema,
        400: authErrorSchema,
        401: authErrorSchema,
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
      body: refreshSchema,
      response: {
        200: authSuccessSchema,
        400: authErrorSchema,
        401: authErrorSchema,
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
        401: authErrorSchema,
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
        401: authErrorSchema,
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

async function requireSession(
  request: FastifyRequest,
  authService: AuthService,
) {
  const authorization = request.headers.authorization;

  if (!authorization?.startsWith('Bearer ')) {
    throw new AuthError(401, 'Authentication required.');
  }

  const accessToken = authorization.slice('Bearer '.length).trim();

  if (!accessToken) {
    throw new AuthError(401, 'Authentication required.');
  }

  return authService.authenticate(accessToken);
}

function sendAuthError(reply: FastifyReply, error: unknown) {
  if (error instanceof AuthError) {
    reply.code(error.statusCode);
    return {
      message: error.message,
    };
  }

  throw error;
}
