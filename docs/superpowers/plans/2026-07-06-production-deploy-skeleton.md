# Production Deploy Skeleton Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Goal 1 production configuration and deployment skeleton: preflight checks, API readiness, Docker/Compose artifacts, and deployment documentation.

**Architecture:** Reuse the existing `config/environments/*` and env-loading scripts as the source of truth. Add a root production preflight script for staging/production safety, expose API readiness through the existing Fastify route registration, and add a Docker Compose example that builds and runs the API with Postgres. Keep mobile runtime config environment-driven and keep server-only secrets out of mobile artifacts.

**Tech Stack:** Node.js 24, npm workspaces, Fastify, PostgreSQL/pg, Vitest, Node built-in `node:test`, Docker, Docker Compose.

---

## File Structure

- `scripts/check-production-readiness.mjs`: new production/staging env preflight. Exports pure validation helpers and runs as a CLI.
- `scripts/check-production-readiness.test.mjs`: new Node built-in test file for preflight validation.
- `package.json`: add root `deploy:check` and `test:deploy` scripts.
- `scripts/run-root-tests.mjs`: add `test:deploy` so root `npm test` includes preflight tests.
- `apps/api/src/routes/health.ts`: extend current `/health` liveness route with `/ready` readiness route.
- `apps/api/src/app.ts`: pass the API database pool to `registerHealthRoutes`.
- `apps/api/test/health.test.ts`: add readiness route tests.
- `Dockerfile`: new root multi-stage API image build.
- `.dockerignore`: new root Docker build ignore file.
- `deploy/docker-compose.example.yml`: new API + Postgres deployment example.
- `deploy/README.md`: new deployment guide.
- `docs/environment-configuration.md`: link to deployment guide, document preflight, and replace repo-local absolute doc links with relative links.

---

### Task 1: Production Readiness Preflight

**Files:**
- Create: `scripts/check-production-readiness.test.mjs`
- Create: `scripts/check-production-readiness.mjs`
- Modify: `package.json`
- Modify: `scripts/run-root-tests.mjs`

- [ ] **Step 1: Write the failing preflight tests**

Create `scripts/check-production-readiness.test.mjs`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateProductionReadiness } from './check-production-readiness.mjs';

function validProductionEnv(overrides = {}) {
  return {
    DATABASE_URL: 'postgresql://baby:secret@db.internal:5432/baby',
    AUTH_TOKEN_SECRET: 'prod-auth-secret-with-enough-length',
    AMAP_WEB_SERVICE_KEY: 'prod-amap-key',
    MOBILE_API_BASE_URL_IOS: 'https://api.baby.example.internal',
    MOBILE_API_BASE_URL_ANDROID: 'https://api.baby.example.internal',
    MOBILE_WS_BASE_URL_IOS: 'wss://api.baby.example.internal',
    MOBILE_WS_BASE_URL_ANDROID: 'wss://api.baby.example.internal',
    ...overrides,
  };
}

function messagesFor(appEnv, env) {
  return validateProductionReadiness({
    appEnv,
    env,
    loadedFiles: [],
  }).errors.map((error) => error.message);
}

describe('validateProductionReadiness', () => {
  it('rejects dev because deploy preflight only applies to non-dev environments', () => {
    assert.deepEqual(messagesFor('dev', validProductionEnv()), [
      'APP_ENV must be staging or production for deployment readiness checks.',
    ]);
  });

  it('accepts a production-shaped environment', () => {
    const result = validateProductionReadiness({
      appEnv: 'production',
      env: validProductionEnv(),
      loadedFiles: ['/repo/config/environments/production.env'],
    });

    assert.deepEqual(result.errors, []);
    assert.equal(result.appEnv, 'production');
    assert.deepEqual(result.loadedFiles, ['/repo/config/environments/production.env']);
  });

  it('rejects placeholder auth secrets', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          AUTH_TOKEN_SECRET: 'replace-me-production-secret',
        }),
      ),
      ['AUTH_TOKEN_SECRET must not use the checked-in placeholder value.'],
    );
  });

  it('rejects placeholder AMap keys', () => {
    assert.deepEqual(
      messagesFor(
        'staging',
        validProductionEnv({
          AMAP_WEB_SERVICE_KEY: 'replace-me-staging-amap-key',
        }),
      ),
      ['AMAP_WEB_SERVICE_KEY must not use the checked-in placeholder value.'],
    );
  });

  it('rejects localhost database URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:54329/baby',
        }),
      ),
      ['DATABASE_URL must not point to a local host for APP_ENV=production.'],
    );
  });

  it('rejects insecure mobile API URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          MOBILE_API_BASE_URL_IOS: 'http://api.baby.example.internal',
        }),
      ),
      ['MOBILE_API_BASE_URL_IOS must use https:// for APP_ENV=production.'],
    );
  });

  it('rejects insecure mobile WebSocket URLs outside dev', () => {
    assert.deepEqual(
      messagesFor(
        'staging',
        validProductionEnv({
          MOBILE_WS_BASE_URL_ANDROID: 'ws://api.baby.example.internal',
        }),
      ),
      ['MOBILE_WS_BASE_URL_ANDROID must use wss:// for APP_ENV=staging.'],
    );
  });

  it('rejects example.com mobile hostnames', () => {
    assert.deepEqual(
      messagesFor(
        'production',
        validProductionEnv({
          MOBILE_API_BASE_URL_ANDROID: 'https://api.example.com',
        }),
      ),
      ['MOBILE_API_BASE_URL_ANDROID must not use an example.com hostname.'],
    );
  });

  it('reports every missing required value', () => {
    assert.deepEqual(messagesFor('production', {}), [
      'DATABASE_URL is required for APP_ENV=production.',
      'AUTH_TOKEN_SECRET is required for APP_ENV=production.',
      'AMAP_WEB_SERVICE_KEY is required for APP_ENV=production.',
      'MOBILE_API_BASE_URL_IOS is required for APP_ENV=production.',
      'MOBILE_API_BASE_URL_ANDROID is required for APP_ENV=production.',
      'MOBILE_WS_BASE_URL_IOS is required for APP_ENV=production.',
      'MOBILE_WS_BASE_URL_ANDROID is required for APP_ENV=production.',
    ]);
  });
});
```

- [ ] **Step 2: Run the preflight tests to verify they fail**

Run:

```bash
node --test scripts/check-production-readiness.test.mjs
```

Expected: FAIL with an import error because `scripts/check-production-readiness.mjs` does not exist yet.

- [ ] **Step 3: Implement the production readiness script**

Create `scripts/check-production-readiness.mjs`:

```js
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadEnvironmentConfig } from './env-utils.mjs';

const deploymentEnvironments = new Set(['staging', 'production']);
const requiredKeys = [
  'DATABASE_URL',
  'AUTH_TOKEN_SECRET',
  'AMAP_WEB_SERVICE_KEY',
  'MOBILE_API_BASE_URL_IOS',
  'MOBILE_API_BASE_URL_ANDROID',
  'MOBILE_WS_BASE_URL_IOS',
  'MOBILE_WS_BASE_URL_ANDROID',
];
const placeholderValues = new Set([
  'replace-me-staging-secret',
  'replace-me-production-secret',
  'replace-me-staging-amap-key',
  'replace-me-production-amap-key',
]);
const localDatabaseHosts = new Set([
  '127.0.0.1',
  'localhost',
  '0.0.0.0',
  '::1',
  '[::1]',
]);
const apiUrlKeys = [
  'MOBILE_API_BASE_URL_IOS',
  'MOBILE_API_BASE_URL_ANDROID',
];
const websocketUrlKeys = [
  'MOBILE_WS_BASE_URL_IOS',
  'MOBILE_WS_BASE_URL_ANDROID',
];

export function validateProductionReadiness({ appEnv, env, loadedFiles = [] }) {
  const errors = [];

  if (!deploymentEnvironments.has(appEnv)) {
    errors.push({
      key: 'APP_ENV',
      message: 'APP_ENV must be staging or production for deployment readiness checks.',
    });
    return { appEnv, loadedFiles, errors };
  }

  for (const key of requiredKeys) {
    const value = readValue(env, key);

    if (!value) {
      errors.push({
        key,
        message: `${key} is required for APP_ENV=${appEnv}.`,
      });
    }
  }

  for (const key of requiredKeys) {
    const value = readValue(env, key);

    if (value && placeholderValues.has(value)) {
      errors.push({
        key,
        message: `${key} must not use the checked-in placeholder value.`,
      });
    }
  }

  const databaseUrl = readValue(env, 'DATABASE_URL');
  if (databaseUrl && isLocalDatabaseUrl(databaseUrl)) {
    errors.push({
      key: 'DATABASE_URL',
      message: `DATABASE_URL must not point to a local host for APP_ENV=${appEnv}.`,
    });
  }

  for (const key of apiUrlKeys) {
    const value = readValue(env, key);
    const url = parseUrl(value);

    if (value && (!url || url.protocol !== 'https:')) {
      errors.push({
        key,
        message: `${key} must use https:// for APP_ENV=${appEnv}.`,
      });
      continue;
    }

    if (url && usesExampleHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use an example.com hostname.`,
      });
    }
  }

  for (const key of websocketUrlKeys) {
    const value = readValue(env, key);
    const url = parseUrl(value);

    if (value && (!url || url.protocol !== 'wss:')) {
      errors.push({
        key,
        message: `${key} must use wss:// for APP_ENV=${appEnv}.`,
      });
      continue;
    }

    if (url && usesExampleHostname(url)) {
      errors.push({
        key,
        message: `${key} must not use an example.com hostname.`,
      });
    }
  }

  return { appEnv, loadedFiles, errors };
}

function readValue(env, key) {
  const raw = env?.[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

function parseUrl(value) {
  if (!value) {
    return null;
  }

  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalDatabaseUrl(value) {
  const url = parseUrl(value);

  if (!url) {
    return false;
  }

  return localDatabaseHosts.has(url.hostname.toLowerCase());
}

function usesExampleHostname(url) {
  return url.hostname.toLowerCase().endsWith('example.com');
}

function formatLoadedFiles(rootDir, loadedFiles) {
  if (loadedFiles.length === 0) {
    return 'none';
  }

  return loadedFiles
    .map((filePath) => path.relative(rootDir, filePath))
    .join(', ');
}

function runCli() {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(currentDir, '..');
  const { appEnv, env, loadedFiles } = loadEnvironmentConfig(rootDir);
  const result = validateProductionReadiness({ appEnv, env, loadedFiles });

  if (result.errors.length > 0) {
    console.error(`Production readiness check failed for APP_ENV=${appEnv}:`);

    for (const error of result.errors) {
      console.error(`- ${error.message}`);
    }

    process.exit(1);
  }

  console.log(`Production readiness check passed for APP_ENV=${appEnv}.`);
  console.log(`Loaded env files: ${formatLoadedFiles(rootDir, loadedFiles)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli();
}
```

- [ ] **Step 4: Add root scripts**

Modify the root `package.json` scripts object by adding:

```json
{
  "deploy:check": "node ./scripts/check-production-readiness.mjs",
  "test:deploy": "node --test ./scripts/check-production-readiness.test.mjs"
}
```

Keep existing script names and ordering readable. One acceptable scripts block shape is:

```json
{
  "scripts": {
    "api:db:init": "npm run db:init --workspace @baby/api",
    "api:db:migrate": "npm run db:migrate --workspace @baby/api",
    "api:db:status": "npm run db:status --workspace @baby/api",
    "start": "npm run start --workspace @baby/mobile",
    "api:start": "npm run start --workspace @baby/api",
    "dev:api": "npm run dev --workspace @baby/api",
    "mobile:android": "npm run android --workspace @baby/mobile",
    "mobile:ios": "npm run ios --workspace @baby/mobile",
    "mobile:build": "npm run build --workspace @baby/mobile",
    "deploy:check": "node ./scripts/check-production-readiness.mjs",
    "test:deploy": "node --test ./scripts/check-production-readiness.test.mjs",
    "lint": "npm run lint --workspace @baby/shared && npm run lint --workspace @baby/api && npm run lint --workspace @baby/mobile",
    "typecheck": "npm run typecheck --workspace @baby/shared && npm run typecheck --workspace @baby/api && npm run typecheck --workspace @baby/mobile",
    "test": "node ./scripts/run-root-tests.mjs",
    "build": "npm run build --workspace @baby/shared && npm run build --workspace @baby/api && npm run build --workspace @baby/mobile"
  }
}
```

- [ ] **Step 5: Include deploy tests in root test**

Modify `scripts/run-root-tests.mjs`:

```js
import { spawnSync } from 'node:child_process';

const commands = [
  ['npm', ['run', 'test:deploy']],
  ['npm', ['run', 'test', '--workspace', '@baby/api']],
  ['npm', ['run', 'test', '--workspace', '@baby/mobile']],
];

for (const [command, args] of commands) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
```

- [ ] **Step 6: Run preflight tests**

Run:

```bash
npm run test:deploy
```

Expected: PASS, with Node test output showing all `validateProductionReadiness` cases passing.

- [ ] **Step 7: Verify real production template still fails preflight**

Run:

```bash
APP_ENV=production npm run deploy:check
```

Expected: FAIL because checked-in `production.env` still contains placeholder/example/local values. The output should include failures for `AUTH_TOKEN_SECRET`, `AMAP_WEB_SERVICE_KEY`, `DATABASE_URL`, and mobile example hostnames.

- [ ] **Step 8: Verify one-shot production-shaped values pass preflight**

Run:

```bash
APP_ENV=production \
DATABASE_URL=postgresql://baby:secret@db.internal:5432/baby \
AUTH_TOKEN_SECRET=prod-auth-secret-with-enough-length \
AMAP_WEB_SERVICE_KEY=prod-amap-key \
MOBILE_API_BASE_URL_IOS=https://api.baby.internal \
MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal \
MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal \
MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal \
npm run deploy:check
```

Expected: PASS with:

```text
Production readiness check passed for APP_ENV=production.
```

- [ ] **Step 9: Commit preflight work**

```bash
git add package.json scripts/run-root-tests.mjs scripts/check-production-readiness.mjs scripts/check-production-readiness.test.mjs
git commit -m "feat: add production readiness preflight"
```

---

### Task 2: API Readiness Endpoint

**Files:**
- Modify: `apps/api/src/routes/health.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/test/health.test.ts`

- [ ] **Step 1: Write failing readiness tests**

Replace `apps/api/test/health.test.ts` with:

```ts
import Fastify from 'fastify';
import { Pool } from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { registerHealthRoutes } from '../src/routes/health.js';
import {
  resetDatabase,
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const databaseUrl = resolveTestDatabaseUrl('test-health-secret');

describe('health routes', () => {
  const apps: Array<{ close: () => Promise<void> }> = [];
  const pools: Pool[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(pools.splice(0).map((pool) => pool.end()));
  });

  it('returns the api health payload', async () => {
    runDatabaseInitialization(databaseUrl);

    const app = buildApp({
      databaseUrl,
      tokenSecret: 'test-health-secret',
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ok',
      service: 'api',
    });
  });

  it('returns ready when the database is reachable and migrations are current', async () => {
    runDatabaseInitialization(databaseUrl);

    const app = buildApp({
      databaseUrl,
      tokenSecret: 'test-health-secret',
    });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/ready',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      service: 'api',
    });
  });

  it('returns not_ready when the database schema is not initialized', async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    pools.push(pool);
    await resetDatabase(pool);

    const app = Fastify({ logger: false });
    await registerHealthRoutes(app, { pool });
    apps.push(app);

    const response = await app.inject({
      method: 'GET',
      url: '/ready',
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'not_ready',
      service: 'api',
      reason: 'database_not_initialized',
    });
  });
});
```

- [ ] **Step 2: Run health tests to verify they fail**

Run:

```bash
npm run test --workspace @baby/api -- health.test.ts
```

Expected: FAIL because `/ready` is not registered and `registerHealthRoutes` does not accept readiness options yet.

- [ ] **Step 3: Implement readiness route**

Replace `apps/api/src/routes/health.ts` with:

```ts
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { getDatabaseMigrationState } from '../database/migrations.js';

type HealthRouteOptions = {
  pool: Pool;
};

type ReadinessReason =
  | 'database_unavailable'
  | 'database_not_initialized'
  | 'pending_migrations'
  | 'migration_history_incompatible';

const healthResponseSchema = {
  type: 'object',
  required: ['status', 'service'],
  properties: {
    status: {
      type: 'string',
      const: 'ok',
    },
    service: {
      type: 'string',
      const: 'api',
    },
  },
} as const;

const readyResponseSchema = {
  type: 'object',
  required: ['status', 'service'],
  properties: {
    status: {
      type: 'string',
      const: 'ready',
    },
    service: {
      type: 'string',
      const: 'api',
    },
  },
} as const;

const notReadyResponseSchema = {
  type: 'object',
  required: ['status', 'service', 'reason'],
  properties: {
    status: {
      type: 'string',
      const: 'not_ready',
    },
    service: {
      type: 'string',
      const: 'api',
    },
    reason: {
      type: 'string',
      enum: [
        'database_unavailable',
        'database_not_initialized',
        'pending_migrations',
        'migration_history_incompatible',
      ],
    },
  },
} as const;

export async function registerHealthRoutes(
  app: FastifyInstance,
  { pool }: HealthRouteOptions,
) {
  app.get(
    '/health',
    {
      schema: {
        response: {
          200: healthResponseSchema,
        },
      },
    },
    async () => ({
      status: 'ok',
      service: 'api',
    }),
  );

  app.get(
    '/ready',
    {
      schema: {
        response: {
          200: readyResponseSchema,
          503: notReadyResponseSchema,
        },
      },
    },
    async (_request, reply) => {
      const readiness = await checkReadiness(pool);

      if (!readiness.ready) {
        return reply.code(503).send({
          status: 'not_ready',
          service: 'api',
          reason: readiness.reason,
        });
      }

      return {
        status: 'ready',
        service: 'api',
      };
    },
  );
}

async function checkReadiness(
  pool: Pool,
): Promise<{ ready: true } | { ready: false; reason: ReadinessReason }> {
  try {
    const state = await getDatabaseMigrationState(pool);

    if (!state.migrationTableExists) {
      return {
        ready: false,
        reason: 'database_not_initialized',
      };
    }

    if (state.missingMigrations.length > 0 || state.changedMigrations.length > 0) {
      return {
        ready: false,
        reason: 'migration_history_incompatible',
      };
    }

    if (state.pendingMigrations.length > 0) {
      return {
        ready: false,
        reason: 'pending_migrations',
      };
    }

    return { ready: true };
  } catch {
    return {
      ready: false,
      reason: 'database_unavailable',
    };
  }
}
```

- [ ] **Step 4: Wire the health routes to the app pool**

Modify `apps/api/src/app.ts` so the health route registration passes the existing `pool`:

```ts
  app.register(registerHealthRoutes, { pool });
```

The surrounding registration block should continue to create one `Pool` in `buildApp()` and close it in the existing `onClose` hook.

- [ ] **Step 5: Run health tests**

Run:

```bash
npm run test --workspace @baby/api -- health.test.ts
```

Expected: PASS.

- [ ] **Step 6: Run full API tests**

Run:

```bash
npm run test --workspace @baby/api
```

Expected: PASS, with the existing API suite plus the new readiness tests.

- [ ] **Step 7: Commit readiness endpoint work**

```bash
git add apps/api/src/routes/health.ts apps/api/src/app.ts apps/api/test/health.test.ts
git commit -m "feat: add api readiness endpoint"
```

---

### Task 3: Docker API Image And Compose Skeleton

**Files:**
- Create: `Dockerfile`
- Create: `.dockerignore`
- Create: `deploy/docker-compose.example.yml`

- [ ] **Step 1: Add the Docker ignore file**

Create `.dockerignore`:

```dockerignore
node_modules/
apps/*/node_modules/
packages/*/node_modules/

apps/api/dist/
packages/shared/dist/
packages/shared/src/*.js

apps/mobile/build/
apps/mobile/coverage/
apps/mobile/android/.gradle/
apps/mobile/android/app/build/
apps/mobile/android/build/
apps/mobile/ios/Pods/
apps/mobile/ios/BabyMobile.xcworkspace/
apps/mobile/vendor/
apps/mobile/src/config/runtime.generated.ts

.agents/
.worktrees/
tmp/
coverage/
.DS_Store

config/environments/*.local.env
```

- [ ] **Step 2: Add the API Dockerfile**

Create `Dockerfile`:

```Dockerfile
FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --workspace @baby/api --workspace @baby/shared --include-workspace-root

COPY apps/api apps/api
COPY packages/shared packages/shared
COPY scripts scripts

RUN npm run build --workspace @baby/shared \
  && npm run build --workspace @baby/api

FROM node:24-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production
ENV APP_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3110

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --omit=dev --workspace @baby/api --workspace @baby/shared --include-workspace-root \
  && npm cache clean --force

COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY scripts/env-utils.mjs scripts/env-utils.mjs
COPY scripts/run-api-with-env.mjs scripts/run-api-with-env.mjs
COPY scripts/run-api-migration.mjs scripts/run-api-migration.mjs
COPY config/environments config/environments

USER node

EXPOSE 3110

CMD ["npm", "run", "api:start"]
```

- [ ] **Step 3: Add the Compose example**

Create `deploy/docker-compose.example.yml`:

```yaml
name: baby

services:
  postgres:
    image: postgres:18
    restart: unless-stopped
    environment:
      POSTGRES_DB: ${POSTGRES_DB:-baby}
      POSTGRES_USER: ${POSTGRES_USER:-baby}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-change-me}
    volumes:
      - postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \"$${POSTGRES_USER}\" -d \"$${POSTGRES_DB}\""]
      interval: 10s
      timeout: 5s
      retries: 5

  api:
    build:
      context: ..
      dockerfile: Dockerfile
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - "${API_PORT:-3110}:3110"
    environment:
      APP_ENV: production
      HOST: 0.0.0.0
      PORT: 3110
      DATABASE_URL: postgresql://${POSTGRES_USER:-baby}:${POSTGRES_PASSWORD:-change-me}@postgres:5432/${POSTGRES_DB:-baby}
      AUTH_TOKEN_SECRET: ${AUTH_TOKEN_SECRET}
      AUTH_ACCESS_TOKEN_TTL_SECONDS: ${AUTH_ACCESS_TOKEN_TTL_SECONDS:-900}
      AUTH_REFRESH_SESSION_TTL_DAYS: ${AUTH_REFRESH_SESSION_TTL_DAYS:-30}
      AMAP_WEB_SERVICE_KEY: ${AMAP_WEB_SERVICE_KEY}
      MOBILE_API_BASE_URL_IOS: ${MOBILE_API_BASE_URL_IOS}
      MOBILE_API_BASE_URL_ANDROID: ${MOBILE_API_BASE_URL_ANDROID}
      MOBILE_WS_BASE_URL_IOS: ${MOBILE_WS_BASE_URL_IOS}
      MOBILE_WS_BASE_URL_ANDROID: ${MOBILE_WS_BASE_URL_ANDROID}
    healthcheck:
      test:
        [
          "CMD-SHELL",
          "node -e \"fetch('http://127.0.0.1:3110/ready').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))\"",
        ]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 20s

volumes:
  postgres-data:
```

- [ ] **Step 4: Validate Docker Compose syntax if Docker Compose is available**

Run:

```bash
docker compose -f deploy/docker-compose.example.yml config
```

Expected: PASS with rendered Compose config. If Docker is not installed or not running, record that exact limitation and continue with file review plus final non-Docker verification commands.

- [ ] **Step 5: Validate Docker build if Docker is available**

Run:

```bash
docker build -t baby-api:local .
```

Expected: PASS. If Docker is not installed or not running, record that exact limitation and continue with `npm run build` in Task 5.

- [ ] **Step 6: Commit Docker skeleton**

```bash
git add Dockerfile .dockerignore deploy/docker-compose.example.yml
git commit -m "build: add docker compose deployment skeleton"
```

---

### Task 4: Deployment Documentation

**Files:**
- Create: `deploy/README.md`
- Modify: `docs/environment-configuration.md`

- [ ] **Step 1: Write the deployment guide**

Create `deploy/README.md`:

````md
# Baby Deployment Skeleton

This directory contains a Docker Compose-oriented deployment skeleton for the Baby API and PostgreSQL.

The skeleton is intentionally provider-neutral. It is suitable for a local rehearsal, a small VPS, or as a reference for a later managed platform setup.

## What This Covers

- API container build
- PostgreSQL service wiring
- production/staging env preflight
- database migration command flow
- liveness and readiness checks
- mobile production runtime config flow

## What This Does Not Cover

- DNS
- TLS certificates
- reverse proxy configuration
- backup and restore automation
- CI
- managed cloud deployment
- observability and alerting

## Required Tools

- Node.js and npm matching the root `package.json` engines
- Docker
- Docker Compose

## Prepare Environment Values

Do not commit real secrets.

For local rehearsal, put real values in `config/environments/production.local.env` or provide them as shell variables.

Minimum production-shaped values:

```env
AUTH_TOKEN_SECRET=replace-with-a-real-long-random-secret
AMAP_WEB_SERVICE_KEY=replace-with-a-real-amap-web-service-key
MOBILE_API_BASE_URL_IOS=https://api.your-domain.example
MOBILE_API_BASE_URL_ANDROID=https://api.your-domain.example
MOBILE_WS_BASE_URL_IOS=wss://api.your-domain.example
MOBILE_WS_BASE_URL_ANDROID=wss://api.your-domain.example
```

For Compose, also provide database values through an untracked `.env` file beside the compose command or shell variables:

```env
POSTGRES_DB=baby
POSTGRES_USER=baby
POSTGRES_PASSWORD=replace-with-a-real-database-password
AUTH_TOKEN_SECRET=replace-with-a-real-long-random-secret
AMAP_WEB_SERVICE_KEY=replace-with-a-real-amap-web-service-key
MOBILE_API_BASE_URL_IOS=https://api.your-domain.example
MOBILE_API_BASE_URL_ANDROID=https://api.your-domain.example
MOBILE_WS_BASE_URL_IOS=wss://api.your-domain.example
MOBILE_WS_BASE_URL_ANDROID=wss://api.your-domain.example
```

## Run Production Readiness Preflight

```bash
APP_ENV=production npm run deploy:check
```

The command fails if production/staging values still use checked-in placeholders, local database hosts, insecure mobile URLs, or `example.com` hostnames.

## Build The API Image

```bash
docker build -t baby-api:local .
```

The image builds `@baby/shared` and `@baby/api`, includes API migrations, and starts the API with:

```bash
npm run api:start
```

## Start PostgreSQL

```bash
docker compose -f deploy/docker-compose.example.yml up -d postgres
```

Wait for the database to become healthy:

```bash
docker compose -f deploy/docker-compose.example.yml ps
```

## Run Database Migrations

Run migrations before sending traffic to the API:

```bash
docker compose -f deploy/docker-compose.example.yml run --rm api npm run api:db:migrate
```

For a first-time database this initializes the schema. For an existing database it applies pending migrations.

## Start The API

```bash
docker compose -f deploy/docker-compose.example.yml up -d api
```

Check service status:

```bash
docker compose -f deploy/docker-compose.example.yml ps
```

## Check Health And Readiness

Liveness:

```bash
curl http://127.0.0.1:3110/health
```

Readiness:

```bash
curl http://127.0.0.1:3110/ready
```

`/health` confirms the API process can respond. `/ready` confirms the API can reach the database and the migration state is current.

## Build Mobile Runtime For Production

Mobile builds read public API and WebSocket URLs from the environment config.

```bash
APP_ENV=production npm run mobile:build
```

The mobile runtime must not contain `DATABASE_URL`, `AUTH_TOKEN_SECRET`, `AMAP_WEB_SERVICE_KEY`, or Postgres credentials.

## Operational Notes

- Keep real secrets outside git.
- Run `npm run deploy:check` before building production artifacts.
- Run migrations before starting a new API version.
- Use `/ready` for load balancer or Compose healthchecks.
- Add TLS, DNS, backups, CI, and observability in later goals.
````

- [ ] **Step 2: Update environment configuration docs**

Modify `docs/environment-configuration.md`:

1. Add a section after "生产保护":

````md
## 部署预检

上线或 staging 演练前先运行：

```bash
APP_ENV=production npm run deploy:check
```

这个命令会复用 `config/environments/` 的加载顺序，并拒绝以下非 dev 风险配置：

- 仍使用仓库模板里的 auth secret 或 AMap key
- `DATABASE_URL` 指向 `127.0.0.1`、`localhost`、`0.0.0.0` 或 `::1`
- mobile API URL 不是 `https://`
- mobile WebSocket URL 不是 `wss://`
- mobile URL 仍使用 `example.com`

完整部署骨架见：

- [部署骨架说明](../deploy/README.md)
````

2. Replace the absolute database migration link near the bottom:

```md
- [数据库 Migration 说明](database-migrations.md)
```

3. Add the deployment guide to the related files list:

```md
- `deploy/README.md`
- `deploy/docker-compose.example.yml`
```

- [ ] **Step 3: Check docs for local absolute links**

Run:

```bash
rg -n "$PWD|\\]\\(/" docs/environment-configuration.md deploy/README.md
```

Expected: no matches.

- [ ] **Step 4: Commit deployment docs**

```bash
git add deploy/README.md docs/environment-configuration.md
git commit -m "docs: document production deployment skeleton"
```

---

### Task 5: Final Verification And Cleanup

**Files:**
- Review all files changed by Tasks 1-4.

- [ ] **Step 1: Verify deploy tests**

Run:

```bash
npm run test:deploy
```

Expected: PASS.

- [ ] **Step 2: Verify API tests**

Run:

```bash
npm run test --workspace @baby/api
```

Expected: PASS.

- [ ] **Step 3: Verify mobile tests still pass through root test if time allows**

Run:

```bash
npm test
```

Expected: PASS. This should now run deploy tests, API tests, and mobile tests.

- [ ] **Step 4: Verify typecheck**

Run:

```bash
npm run typecheck
```

Expected: PASS.

- [ ] **Step 5: Verify build**

Run:

```bash
npm run build
```

Expected: PASS.

- [ ] **Step 6: Verify production preflight fail-fast behavior**

Run:

```bash
APP_ENV=production npm run deploy:check
```

Expected: FAIL against checked-in templates because production still contains placeholder/example/local values. This is the correct safety behavior.

- [ ] **Step 7: Verify production preflight pass behavior with one-shot values**

Run:

```bash
APP_ENV=production \
DATABASE_URL=postgresql://baby:secret@db.internal:5432/baby \
AUTH_TOKEN_SECRET=prod-auth-secret-with-enough-length \
AMAP_WEB_SERVICE_KEY=prod-amap-key \
MOBILE_API_BASE_URL_IOS=https://api.baby.internal \
MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal \
MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal \
MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal \
npm run deploy:check
```

Expected: PASS.

- [ ] **Step 8: Verify Docker artifacts when available**

Run:

```bash
docker compose -f deploy/docker-compose.example.yml config
docker build -t baby-api:local .
```

Expected: PASS if Docker is installed and available. If Docker is unavailable, record the exact command failure in the final report and rely on the non-Docker verification above.

- [ ] **Step 9: Check for secrets and local machine paths**

Run:

```bash
rg -n "replace-with-a-real|prod-auth-secret-with-enough-length|prod-amap-key|$PWD" Dockerfile .dockerignore deploy docs/environment-configuration.md scripts package.json apps/api
```

Expected:

- Documentation may contain instructional `replace-with-a-real...` examples.
- Tests may contain `prod-auth-secret-with-enough-length` and `prod-amap-key` as fake test values.
- No machine-local absolute path matches in committed project files.
- No real secrets are present.

- [ ] **Step 10: Inspect final diff**

Run:

```bash
git status --short --branch
git log --oneline --decorate -8
```

Expected: working tree clean after all task commits.

---

## Implementation Order

1. Task 1: preflight script and tests.
2. Task 2: API readiness endpoint.
3. Task 3: Docker and Compose skeleton.
4. Task 4: deployment docs.
5. Task 5: final verification.

This order keeps code that can be tested locally ahead of deployment artifacts, then documents the exact workflow after the commands and files exist.
