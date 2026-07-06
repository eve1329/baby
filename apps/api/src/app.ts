import Fastify from 'fastify';
import sensible from '@fastify/sensible';
import websocket from '@fastify/websocket';
import { Pool } from 'pg';
import { resolveConfig, type AppConfig } from './config.js';
import { ensureDatabaseIsMigrated } from './database/migrations.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { AuthService } from './modules/auth/service.js';
import { AMapReverseGeocodeClient } from './modules/location/amap.js';
import { registerLocationRoutes } from './modules/location/routes.js';
import { LocationRealtimeHub } from './modules/location/realtime.js';
import { LocationService } from './modules/location/service.js';
import { registerPairingRoutes } from './modules/pairing/routes.js';
import { PairingService } from './modules/pairing/service.js';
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
  const realtimeHub = new LocationRealtimeHub();
  const locationService = new LocationService(
    pool,
    realtimeHub,
    new AMapReverseGeocodeClient(config.amapWebServiceKey),
  );
  const pairingService = new PairingService(pool, {
    publishSharingState: (sharingState) => {
      realtimeHub.publishSharingState(sharingState);
    },
  });

  app.register(sensible);
  app.register(websocket);
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_request, body, done) => {
      try {
        const rawBody = typeof body === 'string' ? body : body.toString('utf8');
        const normalized = rawBody.trim();

        if (!normalized) {
          done(null, {});
          return;
        }

        done(null, JSON.parse(normalized));
      } catch (error) {
        done(error as Error, undefined);
      }
    },
  );
  app.addHook('onReady', async () => {
    await ensureDatabaseIsMigrated(pool);
    locationService.startCleanupScheduler();
  });
  app.addHook('onClose', async () => {
    locationService.stopCleanupScheduler();
    await pool.end();
  });
  app.register(registerHealthRoutes, { pool });
  app.register(async (instance) => {
    await registerAuthRoutes(instance, authService);
  });
  app.register(async (instance) => {
    await registerPairingRoutes(instance, authService, pairingService);
  });
  app.register(async (instance) => {
    await registerLocationRoutes(
      instance,
      authService,
      locationService,
      realtimeHub,
    );
  });

  return app;
}
