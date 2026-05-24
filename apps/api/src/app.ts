import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import { Pool } from 'pg';
import { resolveConfig, type AppConfig } from './config.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { registerHealthRoutes } from './routes/health.js';

export function buildApp(configOverrides: Partial<AppConfig> = {}) {
  const config = resolveConfig(configOverrides);
  const app = Fastify({
    logger: false,
  });
  const pool = new Pool({
    connectionString: config.databaseUrl,
  });
  const authService = new AuthService(pool, config);

  app.register(sensible);
  app.register(websocket);
  app.addHook('onReady', async () => {
    await authService.initialize();
  });
  app.addHook('onClose', async () => {
    await pool.end();
  });
  app.register(registerHealthRoutes);
  app.register(async (instance) => {
    await registerAuthRoutes(instance, authService);
  });

  return app;
}
