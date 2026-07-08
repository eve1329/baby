# Baby Deployment Skeleton

This directory contains a Docker Compose-oriented deployment skeleton for the Baby API and PostgreSQL.

The skeleton is intentionally provider-neutral. It is suitable for a local rehearsal, a small VPS, or as a reference for a later managed platform setup.

For the current `https://gptch.cloud/baby0421/` production deployment, use the
raw Docker/nginx profile in [`baby0421-gptch.md`](baby0421-gptch.md). That file
documents the live host, paths, container names, release flow, rollback checks,
and backup setup. This README remains the provider-neutral Compose reference.

## What This Covers

- API container build
- PostgreSQL service wiring
- production/staging env preflight
- database migration command flow
- liveness and readiness checks
- optional Caddy TLS reverse-proxy configuration
- manual PostgreSQL backup and restore helpers
- mobile production runtime config flow

## What This Does Not Cover

- DNS
- production-specific edge proxy cutover
- automated backup scheduling and off-host retention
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

Minimum keys to provide. Replace every placeholder before running the preflight:

```env
AUTH_TOKEN_SECRET=replace-with-a-real-long-random-secret
AMAP_WEB_SERVICE_KEY=replace-with-a-real-amap-web-service-key
MOBILE_API_BASE_URL_IOS=https://api.example.com
MOBILE_API_BASE_URL_ANDROID=https://api.example.com
MOBILE_WS_BASE_URL_IOS=wss://api.example.com
MOBILE_WS_BASE_URL_ANDROID=wss://api.example.com
```

For Compose, also provide database values through an untracked `.env` file beside the compose command or shell variables:

```env
POSTGRES_DB=baby
POSTGRES_USER=baby
POSTGRES_PASSWORD=replace-with-a-real-database-password
AUTH_TOKEN_SECRET=replace-with-a-real-long-random-secret
AMAP_WEB_SERVICE_KEY=replace-with-a-real-amap-web-service-key
MOBILE_API_BASE_URL_IOS=https://api.example.com
MOBILE_API_BASE_URL_ANDROID=https://api.example.com
MOBILE_WS_BASE_URL_IOS=wss://api.example.com
MOBILE_WS_BASE_URL_ANDROID=wss://api.example.com
```

Important Task 3 update: `deploy/docker-compose.example.yml` now requires `POSTGRES_PASSWORD` and `AUTH_TOKEN_SECRET`; `docker compose ... config` and `up` fail closed when either is missing or empty.

## Run Production Readiness Preflight

```bash
APP_ENV=production npm run deploy:check
```

The command fails if production/staging values still use checked-in placeholders, default database passwords, local database hosts, insecure mobile URLs, or reserved placeholder hostnames such as `example.com`, `.example`, `.invalid`, or `.test`.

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

## PostgreSQL 18 Volume Path

`deploy/docker-compose.example.yml` uses `postgres:18` and mounts the database
volume at `/var/lib/postgresql`. PostgreSQL 18 stores `PGDATA` below that parent
directory, so do not change the mount back to the older
`/var/lib/postgresql/data` path unless you also downgrade the image and verify
the storage layout.

If you already started an earlier copy of this skeleton with the old
`/var/lib/postgresql/data` mount, treat the next deploy as a storage layout
change. Back up or dump the existing database before changing the compose file.
If the old rehearsal data is disposable, remove the old test volume and let
Compose create a fresh one; if it contains data you need, restore from a dump
into the new PostgreSQL 18 layout instead of assuming the named volume already
contains the cluster.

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

## Back Up And Restore PostgreSQL

Create a backup from the running Compose database:

```bash
deploy/scripts/backup-postgres.sh
```

Restore a backup into the running Compose database:

```bash
CONFIRM_RESTORE=baby \
deploy/scripts/restore-postgres.sh deploy/backups/baby-YYYYMMDDTHHMMSSZ.dump
```

Restore runs `pg_restore --clean --if-exists` and overwrites objects in the
target database. Always rehearse restore on a disposable environment before
trusting backups.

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
- Add DNS, automated backup scheduling, off-host backup retention, CI, and
  observability in later goals.
