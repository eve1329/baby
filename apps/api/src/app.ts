import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import { registerHealthRoutes } from './routes/health.js';

export function buildApp() {
  const app = Fastify({
    logger: false,
  });

  app.register(sensible);
  app.register(websocket);
  app.register(registerHealthRoutes);

  return app;
}
