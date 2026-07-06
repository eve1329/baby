# Launch Operations Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the next production-readiness layer after the deployment skeleton: TLS/reverse proxy, database backup/restore, CI, and basic API observability.

**Architecture:** Keep the existing Docker Compose deployment as the provider-neutral baseline. Add optional edge, operations, and CI artifacts around it without changing product behavior. Each task produces an independently verifiable operational capability and keeps secrets outside git.

**Tech Stack:** Docker Compose, Caddy, PostgreSQL 18, Bash, GitHub Actions, Node.js 24, npm workspaces, Fastify, Pino-compatible Fastify logging.

---

## File Structure

- `deploy/Caddyfile.example`: new TLS reverse-proxy configuration for the API.
- `deploy/docker-compose.edge.example.yml`: new optional Caddy edge Compose override.
- `deploy/scripts/backup-postgres.sh`: new Compose-aware PostgreSQL backup helper.
- `deploy/scripts/restore-postgres.sh`: new Compose-aware PostgreSQL restore helper.
- `.gitignore`: ignore local deployment backups.
- `.github/workflows/ci.yml`: new CI workflow for tests, typecheck, build, deploy preflight, and Docker image build.
- `apps/api/src/config.ts`: add API log-level configuration.
- `apps/api/src/app.ts`: enable structured request logging outside development.
- `apps/api/test/config.test.ts`: cover log-level parsing and defaults.
- `apps/api/test/observability.test.ts`: cover request id propagation behavior.
- `deploy/README.md`: document TLS, backups, CI expectations, and production monitoring hooks.
- `docs/environment-configuration.md`: document `API_LOG_LEVEL`.

---

### Task 1: TLS Reverse Proxy With Caddy

**Files:**
- Create: `deploy/Caddyfile.example`
- Create: `deploy/docker-compose.edge.example.yml`
- Modify: `deploy/README.md`

- [ ] **Step 1: Create the Caddyfile**

Create `deploy/Caddyfile.example`:

```caddyfile
{
	email {$ACME_EMAIL}
}

{$PUBLIC_API_DOMAIN} {
	encode zstd gzip

	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "no-referrer"
	}

	reverse_proxy api:3110
}
```

- [ ] **Step 2: Add the Caddy Compose override**

Create `deploy/docker-compose.edge.example.yml`:

```yaml
services:
  caddy:
    image: caddy:2
    restart: unless-stopped
    depends_on:
      api:
        condition: service_healthy
    ports:
      - "${HTTP_PORT:-80}:80"
      - "${HTTPS_PORT:-443}:443"
    environment:
      PUBLIC_API_DOMAIN: ${PUBLIC_API_DOMAIN:?PUBLIC_API_DOMAIN is required}
      ACME_EMAIL: ${ACME_EMAIL:-}
    volumes:
      - ./Caddyfile.example:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config

volumes:
  caddy-data:
  caddy-config:
```

- [ ] **Step 3: Validate Compose rendering**

Run:

```bash
PUBLIC_API_DOMAIN=api.baby.internal \
AUTH_TOKEN_SECRET=compose-test-secret \
AMAP_WEB_SERVICE_KEY=compose-amap \
MOBILE_API_BASE_URL_IOS=https://api.baby.internal \
MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal \
MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal \
MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal \
docker compose \
  -f deploy/docker-compose.example.yml \
  -f deploy/docker-compose.edge.example.yml \
  config
```

Expected: PASS and the rendered services include `caddy`, `api`, and `postgres`.

- [ ] **Step 4: Verify fail-closed domain configuration**

Run:

```bash
AUTH_TOKEN_SECRET=compose-test-secret \
AMAP_WEB_SERVICE_KEY=compose-amap \
MOBILE_API_BASE_URL_IOS=https://api.baby.internal \
MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal \
MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal \
MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal \
docker compose \
  -f deploy/docker-compose.example.yml \
  -f deploy/docker-compose.edge.example.yml \
  config
```

Expected: FAIL with `PUBLIC_API_DOMAIN is required`.

- [ ] **Step 5: Document the edge service**

Update `deploy/README.md` with:

````markdown
## Start TLS Reverse Proxy

Set the public API domain before starting the edge service:

```bash
PUBLIC_API_DOMAIN=api.your-domain.example \
ACME_EMAIL=ops@your-domain.example \
docker compose \
  -f deploy/docker-compose.example.yml \
  -f deploy/docker-compose.edge.example.yml \
  up -d caddy
```

The Caddy service terminates HTTPS and forwards traffic to the internal API
service at `api:3110`. Keep ports 80 and 443 reachable from the public internet
so ACME certificate issuance can complete.
````

- [ ] **Step 6: Commit Task 1**

Run:

```bash
git add deploy/Caddyfile.example deploy/docker-compose.edge.example.yml deploy/README.md
git commit -m "deploy: add caddy tls reverse proxy"
```

---

### Task 2: PostgreSQL Backup And Restore Helpers

**Files:**
- Create: `deploy/scripts/backup-postgres.sh`
- Create: `deploy/scripts/restore-postgres.sh`
- Modify: `.gitignore`
- Modify: `deploy/README.md`

- [ ] **Step 1: Create the backup script**

Create `deploy/scripts/backup-postgres.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.example.yml}"
PROJECT_NAME="${PROJECT_NAME:-baby}"
BACKUP_DIR="${BACKUP_DIR:-deploy/backups}"
POSTGRES_DB="${POSTGRES_DB:-baby}"
POSTGRES_USER="${POSTGRES_USER:-baby}"

mkdir -p "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="${BACKUP_DIR}/${POSTGRES_DB}-${timestamp}.dump"

docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump --format=custom --no-owner --no-acl \
  -U "$POSTGRES_USER" "$POSTGRES_DB" > "$output"

printf '%s\n' "$output"
```

- [ ] **Step 2: Create the restore script**

Create `deploy/scripts/restore-postgres.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -ne 1 ]; then
  printf 'Usage: %s <backup.dump>\n' "$0" >&2
  exit 2
fi

backup_file="$1"

if [ ! -f "$backup_file" ]; then
  printf 'Backup file not found: %s\n' "$backup_file" >&2
  exit 2
fi

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.example.yml}"
PROJECT_NAME="${PROJECT_NAME:-baby}"
POSTGRES_DB="${POSTGRES_DB:-baby}"
POSTGRES_USER="${POSTGRES_USER:-baby}"

docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" exec -T postgres \
  pg_restore --clean --if-exists --no-owner --no-acl \
  -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$backup_file"
```

- [ ] **Step 3: Make scripts executable and ignore backups**

Run:

```bash
chmod +x deploy/scripts/backup-postgres.sh deploy/scripts/restore-postgres.sh
```

Add this line to `.gitignore`:

```gitignore
deploy/backups/
```

- [ ] **Step 4: Syntax-check the scripts**

Run:

```bash
bash -n deploy/scripts/backup-postgres.sh
bash -n deploy/scripts/restore-postgres.sh
```

Expected: both commands exit 0.

- [ ] **Step 5: Rehearse backup and restore**

Run this command from the repo root:

```bash
set -euo pipefail
PROJECT_NAME="babybackupsmoke$(date +%s)"
export PROJECT_NAME
export AUTH_TOKEN_SECRET=backup-smoke-secret
export AMAP_WEB_SERVICE_KEY=backup-smoke-amap
export MOBILE_API_BASE_URL_IOS=https://api.baby.internal
export MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal
export MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal
export MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal
export POSTGRES_DB=baby
export POSTGRES_USER=baby
export POSTGRES_PASSWORD=change-me

cleanup() {
  docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml up -d postgres
until docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml exec -T postgres pg_isready -U baby -d baby >/dev/null 2>&1; do
  sleep 1
done

docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml run --rm api npm run api:db:migrate
docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml exec -T postgres \
  psql -U baby -d baby -v ON_ERROR_STOP=1 \
  -c "CREATE TABLE backup_marker (id integer PRIMARY KEY, note text NOT NULL); INSERT INTO backup_marker VALUES (1, 'backup-ok');"

backup_file="$(BACKUP_DIR=/tmp PROJECT_NAME="$PROJECT_NAME" deploy/scripts/backup-postgres.sh)"
docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml exec -T postgres \
  psql -U baby -d baby -v ON_ERROR_STOP=1 -c "DROP TABLE backup_marker;"
PROJECT_NAME="$PROJECT_NAME" deploy/scripts/restore-postgres.sh "$backup_file"
marker="$(docker compose -p "$PROJECT_NAME" -f deploy/docker-compose.example.yml exec -T postgres \
  psql -U baby -d baby -At -v ON_ERROR_STOP=1 -c "SELECT note FROM backup_marker WHERE id = 1;")"
test "$marker" = "backup-ok"
```

Expected: command exits 0 and the marker query returns `backup-ok`.

- [ ] **Step 6: Document backup and restore**

Add a section to `deploy/README.md`:

````markdown
## Back Up And Restore PostgreSQL

Create a backup from the running Compose database:

```bash
deploy/scripts/backup-postgres.sh
```

Restore a backup into the running Compose database:

```bash
deploy/scripts/restore-postgres.sh deploy/backups/baby-YYYYMMDDTHHMMSSZ.dump
```

Always rehearse restore on a disposable environment before trusting backups.
````

- [ ] **Step 7: Commit Task 2**

Run:

```bash
git add .gitignore deploy/README.md deploy/scripts/backup-postgres.sh deploy/scripts/restore-postgres.sh
git commit -m "deploy: add postgres backup restore helpers"
```

---

### Task 3: Continuous Integration

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `deploy/README.md`

- [ ] **Step 1: Create the CI workflow**

Create `.github/workflows/ci.yml`:

```yaml
name: CI

on:
  pull_request:
  push:
    branches:
      - main

jobs:
  test:
    runs-on: ubuntu-latest

    services:
      postgres:
        image: postgres:18
        env:
          POSTGRES_DB: baby
          POSTGRES_USER: postgres
          POSTGRES_PASSWORD: postgres
        ports:
          - 54329:5432
        options: >-
          --health-cmd "pg_isready -U postgres -d baby"
          --health-interval 10s
          --health-timeout 5s
          --health-retries 5

    steps:
      - name: Check out repository
        uses: actions/checkout@v4

      - name: Set up Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '24.13.0'
          cache: npm

      - name: Install dependencies
        run: npm ci

      - name: Run tests
        env:
          APP_ENV: dev
          DATABASE_URL: postgresql://postgres:postgres@127.0.0.1:54329/baby
        run: npm test

      - name: Typecheck
        run: npm run typecheck

      - name: Build
        run: npm run build

      - name: Deployment preflight
        env:
          APP_ENV: production
          DATABASE_URL: postgresql://baby:secret@db.internal:5432/baby
          AUTH_TOKEN_SECRET: ci-production-shaped-secret
          AMAP_WEB_SERVICE_KEY: ci-amap-key
          MOBILE_API_BASE_URL_IOS: https://api.baby.internal
          MOBILE_API_BASE_URL_ANDROID: https://api.baby.internal
          MOBILE_WS_BASE_URL_IOS: wss://api.baby.internal
          MOBILE_WS_BASE_URL_ANDROID: wss://api.baby.internal
        run: npm run deploy:check

      - name: Docker build
        run: docker build -t baby-api:ci .
```

- [ ] **Step 2: Validate workflow YAML shape**

Run:

```bash
ruby -e "require 'yaml'; YAML.load_file('.github/workflows/ci.yml'); puts 'workflow yaml ok'"
```

Expected: prints `workflow yaml ok`.

- [ ] **Step 3: Run the same local verification commands**

Run:

```bash
npm test
npm run typecheck
npm run build
APP_ENV=production npm run deploy:check
docker build -t baby-api:ci-local .
```

Expected: all commands exit 0 when `config/environments/production.local.env` contains production-shaped values.

- [ ] **Step 4: Document CI expectations**

Add to `deploy/README.md`:

````markdown
## CI Gate

CI must run root tests, typecheck, build, deployment preflight, and Docker image
build before changes reach `main`. API tests require a PostgreSQL 18 service on
`127.0.0.1:54329`.
````

- [ ] **Step 5: Commit Task 3**

Run:

```bash
git add .github/workflows/ci.yml deploy/README.md
git commit -m "ci: add production readiness gate"
```

---

### Task 4: Basic API Observability

**Files:**
- Modify: `apps/api/src/config.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/test/config.test.ts`
- Create: `apps/api/test/observability.test.ts`
- Modify: `docs/environment-configuration.md`
- Modify: `deploy/README.md`

- [ ] **Step 1: Add failing config tests for log level**

Append to `apps/api/test/config.test.ts`:

```ts
  it('defaults API logging to info outside dev', () => {
    expect(
      resolveConfig({
        environment: 'production',
        tokenSecret: 'production-secret',
      }).logLevel,
    ).toBe('info');
  });

  it('accepts supported API log levels', () => {
    process.env.API_LOG_LEVEL = 'warn';

    try {
      expect(
        resolveConfig({
          environment: 'staging',
          tokenSecret: 'staging-secret',
        }).logLevel,
      ).toBe('warn');
    } finally {
      delete process.env.API_LOG_LEVEL;
    }
  });
```

Run:

```bash
npm run test --workspace @baby/api -- config.test.ts
```

Expected: FAIL because `logLevel` does not exist yet.

- [ ] **Step 2: Add log-level config**

Modify `apps/api/src/config.ts`:

```ts
export type AppLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type AppConfig = {
  environment: AppEnvironment;
  databaseUrl: string;
  tokenSecret: string;
  accessTokenTtlSeconds: number;
  refreshSessionTtlDays: number;
  amapWebServiceKey: string | null;
  logLevel: AppLogLevel;
};
```

Add this helper near the other readers:

```ts
function readLogLevel(value: string | undefined): AppLogLevel {
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') {
    return value;
  }

  return 'info';
}
```

Set `logLevel` in `resolveConfig`:

```ts
    logLevel:
      overrides.logLevel ??
      readLogLevel(process.env.API_LOG_LEVEL),
```

- [ ] **Step 3: Enable structured Fastify logging outside dev**

Modify `apps/api/src/app.ts`:

```ts
  const app = Fastify({
    logger:
      config.environment === 'dev'
        ? false
        : {
            level: config.logLevel,
          },
    requestIdHeader: 'x-request-id',
  });
```

Add this hook after the content-type parser setup:

```ts
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });
```

- [ ] **Step 4: Add request id behavior test**

Create `apps/api/test/observability.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  resolveTestDatabaseUrl,
  runDatabaseInitialization,
} from './testConfig.js';

const databaseUrl = resolveTestDatabaseUrl('test-observability-secret');

describe('observability behavior', () => {
  it('echoes request ids through Fastify request id handling', async () => {
    runDatabaseInitialization(databaseUrl);

    const app = buildApp({
      databaseUrl,
      environment: 'staging',
      tokenSecret: 'test-observability-secret',
      logLevel: 'error',
    });

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/health',
        headers: {
          'x-request-id': 'request-id-test',
        },
      });

      expect(response.statusCode).toBe(200);
      expect(response.headers['x-request-id']).toBe('request-id-test');
    } finally {
      await app.close();
    }
  });
});
```

- [ ] **Step 5: Run API tests and typecheck**

Run:

```bash
npm run test --workspace @baby/api
npm run typecheck --workspace @baby/api
```

Expected: both commands exit 0.

- [ ] **Step 6: Document API logging**

Add `API_LOG_LEVEL` to `docs/environment-configuration.md` and `deploy/README.md`:

````markdown
## API Logging

Set `API_LOG_LEVEL` to `debug`, `info`, `warn`, or `error`. The API disables
structured request logging in `dev` and enables it for `staging` and
`production`. Requests may provide `x-request-id`; otherwise Fastify generates
one.
````

- [ ] **Step 7: Commit Task 4**

Run:

```bash
git add apps/api/src/config.ts apps/api/src/app.ts apps/api/test/config.test.ts apps/api/test/observability.test.ts docs/environment-configuration.md deploy/README.md
git commit -m "feat: add basic api observability"
```

---

## Final Verification

- [ ] **Step 1: Run full test suite**

Run:

```bash
npm test
```

Expected: deploy, API, and mobile tests all pass.

- [ ] **Step 2: Run typecheck**

Run:

```bash
npm run typecheck
```

Expected: shared, API, and mobile typecheck pass.

- [ ] **Step 3: Run build**

Run:

```bash
npm run build
```

Expected: shared/API/mobile build pass.

- [ ] **Step 4: Run production preflight**

Run:

```bash
APP_ENV=production npm run deploy:check
```

Expected: PASS when `config/environments/production.local.env` contains production-shaped non-placeholder values.

- [ ] **Step 5: Run Docker build**

Run:

```bash
docker build -t baby-api:ops-hardening .
```

Expected: image build exits 0.

- [ ] **Step 6: Run Compose render**

Run:

```bash
PUBLIC_API_DOMAIN=api.baby.internal \
AUTH_TOKEN_SECRET=compose-test-secret \
AMAP_WEB_SERVICE_KEY=compose-amap \
MOBILE_API_BASE_URL_IOS=https://api.baby.internal \
MOBILE_API_BASE_URL_ANDROID=https://api.baby.internal \
MOBILE_WS_BASE_URL_IOS=wss://api.baby.internal \
MOBILE_WS_BASE_URL_ANDROID=wss://api.baby.internal \
docker compose \
  -f deploy/docker-compose.example.yml \
  -f deploy/docker-compose.edge.example.yml \
  config
```

Expected: PASS and rendered services include `postgres`, `api`, and `caddy`.

---

## Self-Review

- Spec coverage: TLS/reverse proxy is covered by Task 1, backup/restore by Task 2, CI by Task 3, and basic observability by Task 4.
- Placeholder scan: no step contains unresolved implementation placeholders; example domains and secrets are explicitly rehearsal values.
- Type consistency: `AppConfig.logLevel` and `AppLogLevel` are introduced before tests and `buildApp` use them.
- Scope check: this plan does not add rate limiting, account deletion, mobile permission UX, or managed cloud deployment. Those remain separate launch goals.
