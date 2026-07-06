# Production Deploy Skeleton Design

## Context

The Baby repo already has the first half of Goal 1 in place:

- `config/environments/dev.env`, `staging.env`, and `production.env` define environment-specific values.
- `scripts/env-utils.mjs` loads checked-in env templates, local overrides, and shell variables in a stable order.
- API and mobile npm commands already run through env-loading wrappers.
- Mobile runtime config is generated from env values instead of hard-coded source constants.
- The API rejects placeholder `AUTH_TOKEN_SECRET` values outside `dev`.
- The API startup path checks that database migrations are initialized and current.

The missing piece is a minimal production deployment skeleton: a repeatable way to check production/staging config, build and run the API, connect Postgres, expose health/readiness signals, and document the operator flow.

This design uses the user-approved direction: a Docker Compose-oriented deployment skeleton suitable for personal/self-hosted use.

## Goals

- Provide a minimal, self-hostable API deployment skeleton without binding the project to one cloud provider.
- Add production/staging readiness checks that fail before deployment when required env values still point at local, placeholder, or example values.
- Keep mobile runtime configuration switchable through env values and keep API-only secrets out of the mobile bundle.
- Add an API readiness endpoint that can be used by Compose healthchecks, reverse proxies, or manual smoke checks.
- Document a clear deployment path for local rehearsal, staging-like, and production-like environments.

## Non-Goals

- Do not add GitHub Actions or another CI system in this goal.
- Do not choose or configure a managed platform such as Railway, Render, Fly.io, ECS, or Kubernetes.
- Do not provision real DNS, TLS certificates, domains, servers, or secret stores.
- Do not redesign the database migration system; reuse the existing migration commands and startup guard.
- Do not change mobile product behavior, location permissions, map UI, pairing flow, or auth UX.
- Do not commit real secrets, AMap keys, production database URLs, or private hostnames.

## Approaches Considered

### Option A: Docker Compose skeleton with API image, Postgres service, preflight checks, readiness, and docs

Recommendation: choose this now.

Why:

- Gives the project a realistic deployment loop without committing to a cloud vendor.
- Matches the current personal-use scope and can run on a VPS or local Docker host.
- Lets the API, database, env files, migrations, and healthchecks be exercised together.
- Creates a clear foundation for future CI or platform-specific deployment work.

Trade-offs:

- It does not solve TLS, DNS, backups, or secret management by itself.
- It still requires an operator to provide real production values outside the repo.

### Option B: Pure npm scripts and documentation only

Recommendation: reject for this goal.

Why not:

- Smaller change, but it leaves the deploy shape too abstract.
- Does not prove that the API and Postgres can be wired together as runnable services.
- Makes future server setup depend on tribal knowledge instead of committed artifacts.

### Option C: Platform-specific deployment skeleton

Recommendation: defer.

Why defer:

- A platform has not been chosen.
- Premature platform decisions would create churn if the project later moves to a VPS, managed container host, or PaaS.
- Compose artifacts can still inform a future platform configuration.

## Chosen Design

Use Option A.

The repo will gain a Docker-based production skeleton while preserving the existing env and npm workflow. The API image will build the monorepo, copy only runtime files needed by the API, and start `@baby/api` in production mode. A Compose example will run Postgres and the API together, inject config through env files and shell variables, expose the API port, and define a readiness-oriented healthcheck.

Before a staging or production deployment, operators will run a preflight command. The preflight command will load the same env files as the rest of the repo and reject values that are unsafe for non-dev usage.

## Architecture

### 1. Production preflight

Create a Node script:

- `scripts/check-production-readiness.mjs`

Responsibilities:

- Load env values with `loadEnvironmentConfig(rootDir)`.
- Require `APP_ENV` to be `staging` or `production`; reject `dev`.
- Require non-empty values for:
  - `DATABASE_URL`
  - `AUTH_TOKEN_SECRET`
  - `AMAP_WEB_SERVICE_KEY`
  - `MOBILE_API_BASE_URL_IOS`
  - `MOBILE_API_BASE_URL_ANDROID`
  - `MOBILE_WS_BASE_URL_IOS`
  - `MOBILE_WS_BASE_URL_ANDROID`
- Reject placeholder values already used in checked-in templates:
  - `replace-me-staging-secret`
  - `replace-me-production-secret`
  - `replace-me-staging-amap-key`
  - `replace-me-production-amap-key`
- Reject production/staging database URLs that point to localhost-style hosts:
  - `127.0.0.1`
  - `localhost`
  - `0.0.0.0`
  - `::1`
- Reject production/staging mobile API URLs that are not `https:`.
- Reject production/staging mobile WebSocket URLs that are not `wss:`.
- Reject template hostnames ending in `example.com`.

Output:

- On success, print the current `APP_ENV` and the names of loaded env files without printing secret values.
- On failure, print each failing variable and a short reason, then exit non-zero.

### 2. API readiness endpoint

Keep the existing `GET /health` route as a lightweight liveness check.

Add a new readiness route:

- `GET /ready`

Behavior:

- Returns HTTP `200` with `{ status: 'ready', service: 'api' }` when the database is reachable and migrations are current.
- Returns HTTP `503` with `{ status: 'not_ready', service: 'api', reason: '<safe reason>' }` when the database is not initialized, has pending migrations, has incompatible migration history, or cannot be reached.
- Does not expose connection strings, SQL text, secret values, stack traces, or raw upstream error payloads.

Implementation should reuse the existing migration state checks rather than creating a second migration system.

### 3. Docker API image

Create a root-level `Dockerfile` for the API service.

The image should:

- Use a Node 24 image compatible with the root `package.json` engine requirement.
- Install dependencies from root workspace lockfiles.
- Build `@baby/shared` and `@baby/api`.
- Include API migrations in the built API output.
- Run as a non-root user when supported by the base image.
- Expose API port `3110`.
- Start with `npm run api:start`.

The image should not include mobile native build outputs, local env overrides, `.agents`, worktrees, or host `node_modules`.

### 4. Docker ignore rules

Create a root-level `.dockerignore`.

Exclude:

- `node_modules`
- workspace `node_modules`
- API and shared `dist` directories from the host
- mobile build output
- iOS Pods and Xcode workspace output
- Android build output
- `.agents`
- `.worktrees`
- `tmp`
- local env override files
- coverage output
- `.DS_Store`

The Docker build must create its own clean build output inside the image.

### 5. Compose example

Create:

- `deploy/docker-compose.example.yml`

Services:

- `postgres`
  - image: `postgres:18`
  - persistent volume for database data
  - env variables for database name, user, and password
  - healthcheck using `pg_isready`
- `api`
  - built from the root `Dockerfile`
  - depends on healthy Postgres
  - exposes `3110`
  - sets `APP_ENV=production`
  - receives `DATABASE_URL`, `AUTH_TOKEN_SECRET`, `AMAP_WEB_SERVICE_KEY`, and token TTL env values
  - healthcheck calls `GET /ready`

The compose file should remain an example. It should reference variables that operators provide through a local `.env` file or shell environment and should not include real secrets.

### 6. Deployment documentation

Create:

- `deploy/README.md`

Cover:

- Required local tools: Node/npm for preflight and Docker/Compose for the skeleton.
- How to prepare `config/environments/production.local.env` or a deploy-time `.env` file without committing secrets.
- How to run preflight for staging/production.
- How to build the API image.
- How to initialize or migrate the database using the existing commands.
- How to start the Compose stack.
- How to check `/health` and `/ready`.
- How to build mobile runtime artifacts for production.
- What is intentionally not covered yet: TLS, DNS, backup/restore, CI, platform deployment, observability.

Update `docs/environment-configuration.md` to link to the deployment guide and fix any repo-local absolute links that should be relative.

## Data Flow

### API deploy flow

1. Operator writes real non-dev values outside version control.
2. Operator runs production readiness preflight.
3. Operator builds the API image.
4. Operator runs database initialization or migration using existing commands.
5. Operator starts the Compose stack.
6. Compose healthcheck calls `/ready`.
7. API reports ready only when database connectivity and migration state are valid.

### Mobile production build flow

1. Operator sets `APP_ENV=production`.
2. Operator provides production mobile API and WebSocket URLs through env files or shell variables.
3. Operator runs the existing mobile build command.
4. `scripts/generate-mobile-runtime-config.mjs` writes production runtime URLs.
5. Mobile bundle contains only public API/WS URLs, not API-only secrets.

## Security

- Real secrets must live in local override files, shell environment, Docker host secret management, or an untracked deploy `.env` file.
- `AMAP_WEB_SERVICE_KEY` remains API-side only.
- Mobile runtime config must not include database URLs, auth secrets, AMap keys, or Postgres credentials.
- Preflight output must name failing variables but must not print secret values.
- Readiness output must not expose database URLs, SQL statements, stack traces, or secret values.

## Error Handling

### Preflight

- Missing required variable: fail with `KEY is required for APP_ENV=<env>`.
- Placeholder variable: fail with `KEY must not use the checked-in placeholder value`.
- Local database host in non-dev env: fail with `DATABASE_URL must not point to a local host for APP_ENV=<env>`.
- Insecure mobile API URL: fail with `KEY must use https:// for APP_ENV=<env>`.
- Insecure mobile WebSocket URL: fail with `KEY must use wss:// for APP_ENV=<env>`.
- Example hostname: fail with `KEY must not use an example.com hostname`.

### Readiness

- Database unavailable: return `503` with a safe reason such as `database_unavailable`.
- Migration table missing: return `503` with `database_not_initialized`.
- Pending migrations: return `503` with `pending_migrations`.
- Incompatible migration history: return `503` with `migration_history_incompatible`.

## Testing

### Preflight script tests

Add focused tests for the readiness script behavior using child-process execution or exported pure validation helpers.

Required cases:

- `APP_ENV=dev` fails for production readiness.
- A valid production-shaped env passes.
- Placeholder auth secret fails.
- Placeholder AMap key fails.
- Localhost database URL fails.
- `http://` mobile API URL fails.
- `ws://` mobile WebSocket URL fails.
- `example.com` mobile hostname fails.

### API readiness tests

Extend API health tests:

- `/health` continues to return the existing liveness payload.
- `/ready` returns `200` when test database migrations are initialized.
- `/ready` returns `503` when the database schema is not initialized.

### Verification commands

Run before completion:

```bash
npm run test --workspace @baby/api
npm run typecheck
npm run build
APP_ENV=production npm run deploy:check
```

For `APP_ENV=production npm run deploy:check`, use non-secret placeholder-like test values only in an untracked local override or one-shot shell variables that satisfy validation rules.

## File Targets

Create:

- `Dockerfile`
- `.dockerignore`
- `deploy/docker-compose.example.yml`
- `deploy/README.md`
- `scripts/check-production-readiness.mjs`

Modify:

- `package.json`
- `apps/api/src/routes/health.ts`
- `apps/api/test/health.test.ts`
- `docs/environment-configuration.md`

Potentially modify:

- `scripts/env-utils.mjs` if the preflight script benefits from a shared validation helper.

## Acceptance Criteria

- A developer can inspect committed docs and run a documented Docker Compose deployment rehearsal without changing TypeScript source code.
- `npm run deploy:check` exists and fails fast for unsafe staging/production env values.
- API exposes both liveness and readiness endpoints.
- Compose example uses the API readiness endpoint for healthchecking.
- Docker build context excludes local secrets and heavy/generated host artifacts.
- Mobile production API and WebSocket URLs remain environment-driven.
- No real secrets or private production hostnames are committed.
- Existing API tests and typechecks still pass.
