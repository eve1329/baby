import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './service.js';
import { AuthError } from './service.js';

export async function requireSession(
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

export function sendAuthError(reply: FastifyReply, error: unknown) {
  if (error instanceof AuthError) {
    reply.code(error.statusCode);
    return {
      message: error.message,
    };
  }

  throw error;
}
