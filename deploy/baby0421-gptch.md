# baby0421 gptch.cloud Deployment Profile

This profile documents the current production deployment for the Baby API at:

```text
https://gptch.cloud/baby0421/
```

It is intentionally separate from `deploy/README.md`, which describes the
provider-neutral Docker Compose skeleton. The live `gptch.cloud/baby0421`
deployment is a raw Docker plus nginx setup on a shared host.

## Topology

- Public URL: `https://gptch.cloud/baby0421/`
- Public health check: `https://gptch.cloud/baby0421/health`
- Public readiness check: `https://gptch.cloud/baby0421/ready`
- Public entry host: `root@155.103.156.2`
- Important caveat: the local SSH alias `root` has pointed at an old/stale
  `gptch.cloud` host before. Use the explicit `root@155.103.156.2` target for
  this deployment unless SSH config has been intentionally updated.
- Shared nginx site: `/etc/nginx/sites-enabled/gptch.cloud`
- Baby nginx snippet: `/etc/nginx/snippets/baby0421.conf`
- Preserve existing shared routes:
  - `https://gptch.cloud/`
  - `https://gptch.cloud/image/`

## Remote Paths

- Release archives: `/root/baby0421/releases/`
- Env file: `/root/baby0421/deploy/baby0421.env`
- Env backups: `/root/baby0421/deploy/baby0421.env.bak.*`
- Nginx backups: `/root/baby0421/nginx-backups/`
- Postgres backup script: `/root/baby0421/deploy/backup-postgres.sh`
- Postgres backup directory: `/root/baby0421/backups/postgres/`
- Backup cron file: `/etc/cron.d/baby0421-postgres-backup`

## Containers And Network

- API container: `baby0421-api`
- Database container: `baby0421-postgres`
- Docker network: `baby0421-net`
- Database image: `postgres:18`
- Database volume: `baby0421-postgres-data`
- API listen port in container: `3110`
- API host binding: `127.0.0.1:3110->3110`

Current production API image at the time this profile was written:

```text
baby0421:codex-20260707101029-amap
```

## Secrets

Real values live only in:

```text
/root/baby0421/deploy/baby0421.env
```

Do not print this file, commit it, paste it into tickets, or copy full secret
values into handoff files. It must contain at least:

```env
APP_ENV=production
HOST=0.0.0.0
PORT=3110
DATABASE_URL=...
AUTH_TOKEN_SECRET=...
AUTH_ACCESS_TOKEN_TTL_SECONDS=900
AUTH_REFRESH_SESSION_TTL_DAYS=30
AMAP_WEB_SERVICE_KEY=...
MOBILE_API_BASE_URL_IOS=https://gptch.cloud/baby0421
MOBILE_API_BASE_URL_ANDROID=https://gptch.cloud/baby0421
MOBILE_WS_BASE_URL_IOS=wss://gptch.cloud/baby0421
MOBILE_WS_BASE_URL_ANDROID=wss://gptch.cloud/baby0421
```

`AMAP_WEB_SERVICE_KEY` must be an AMap Web Service key, not a Web JS API key.

Before editing the env file, make a permission-preserving backup:

```bash
ssh root@155.103.156.2 \
  'cp -p /root/baby0421/deploy/baby0421.env /root/baby0421/deploy/baby0421.env.bak.$(date -u +%Y%m%dT%H%M%SZ)'
```

After changing env values, recreate `baby0421-api`; Docker containers do not
reload env files in place.

## Build A Release Image

Build from the repo root. Use a timestamped tag so rollback remains explicit:

```bash
TAG="baby0421:codex-$(date -u +%Y%m%d%H%M%S)"
docker buildx build --platform linux/amd64 -t "$TAG" --load .
docker image inspect "$TAG" --format 'id={{.Id}} os={{.Os}} arch={{.Architecture}}'
```

The inspect output must report:

```text
os=linux arch=amd64
```

Archive and checksum the image:

```bash
ARCHIVE="/tmp/${TAG/:/-}.tar.gz"
docker save "$TAG" | gzip -c > "$ARCHIVE"
shasum -a 256 "$ARCHIVE"
```

## Transfer And Load

Copy the archive to the release directory and verify the checksum on both ends:

```bash
REMOTE="/root/baby0421/releases/$(basename "$ARCHIVE")"
scp "$ARCHIVE" root@155.103.156.2:"$REMOTE"

LOCAL_SHA="$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')"
REMOTE_SHA="$(ssh root@155.103.156.2 "sha256sum '$REMOTE' | awk '{print \$1}'")"
test "$LOCAL_SHA" = "$REMOTE_SHA"
```

Load and inspect the remote image:

```bash
ssh root@155.103.156.2 "
  gzip -dc '$REMOTE' | docker load
  docker image inspect '$TAG' --format 'id={{.Id}} os={{.Os}} arch={{.Architecture}}'
"
```

## Candidate Check

Start the new image on a temporary local-only port before replacing production:

```bash
ssh root@155.103.156.2 "
  set -eu
  docker rm -f baby0421-api-candidate >/dev/null 2>&1 || true
  docker run -d \
    --name baby0421-api-candidate \
    --env-file /root/baby0421/deploy/baby0421.env \
    --network baby0421-net \
    -p 127.0.0.1:3111:3110 \
    '$TAG' >/dev/null

  for i in \$(seq 1 30); do
    if curl -fsS http://127.0.0.1:3111/health >/dev/null; then
      docker rm -f baby0421-api-candidate >/dev/null
      exit 0
    fi
    sleep 1
  done

  docker logs --tail=100 baby0421-api-candidate >&2 || true
  docker rm -f baby0421-api-candidate >/dev/null || true
  exit 1
"
```

## Replace The API Container

This is a stop-then-start replacement, so expect a short API interruption. The
script below rolls back to the previous image if the new container does not pass
local health checks.

```bash
ssh root@155.103.156.2 "
  set -eu
  NEW_IMAGE='$TAG'
  ENV_FILE=/root/baby0421/deploy/baby0421.env
  OLD_IMAGE=\$(docker inspect baby0421-api --format '{{.Config.Image}}')

  docker rm -f baby0421-api >/dev/null
  docker run -d \
    --name baby0421-api \
    --restart unless-stopped \
    --env-file \"\$ENV_FILE\" \
    --network baby0421-net \
    -p 127.0.0.1:3110:3110 \
    \"\$NEW_IMAGE\" >/dev/null

  for i in \$(seq 1 30); do
    if curl -fsS http://127.0.0.1:3110/health >/dev/null; then
      docker inspect baby0421-api --format 'running_image={{.Config.Image}} status={{.State.Status}}'
      exit 0
    fi
    sleep 1
  done

  docker logs --tail=100 baby0421-api >&2 || true
  docker rm -f baby0421-api >/dev/null || true
  docker run -d \
    --name baby0421-api \
    --restart unless-stopped \
    --env-file \"\$ENV_FILE\" \
    --network baby0421-net \
    -p 127.0.0.1:3110:3110 \
    \"\$OLD_IMAGE\" >/dev/null
  exit 1
"
```

## Verify Production

Run these checks after every release:

```bash
curl -sS --fail https://gptch.cloud/baby0421/health
curl -sS --fail https://gptch.cloud/baby0421/ready
curl -sS -o /dev/null -w 'root_status=%{http_code}\n' https://gptch.cloud/
curl -sS -o /dev/null -w 'image_status=%{http_code}\n' https://gptch.cloud/image/
```

Check the remote container and nginx state:

```bash
ssh root@155.103.156.2 "
  docker ps --filter name=baby0421 --format '{{.Names}} {{.Image}} {{.Status}}'
  nginx -t
"
```

For AMap reverse-geocode changes, run an authenticated public E2E flow and
delete any temporary `codex-*` users from production afterward.

## Nginx Route Shape

The nginx route intentionally strips the `/baby0421/` prefix before proxying
deeper API routes to Fastify:

```nginx
location = /baby0421 {
  return 301 /baby0421/;
}

location = /baby0421/ {
  default_type application/json;
  return 200 '{"status":"ok","service":"api","health":"/baby0421/health","ready":"/baby0421/ready"}';
}

location /baby0421/ {
  proxy_pass http://127.0.0.1:3110/;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Real-IP $remote_addr;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection $connection_upgrade;
}
```

After editing nginx:

```bash
ssh root@155.103.156.2 'nginx -t && systemctl reload nginx'
```

## Database Backup

The host-local backup setup is:

- Script: `/root/baby0421/deploy/backup-postgres.sh`
- Cron: `/etc/cron.d/baby0421-postgres-backup`
- Schedule: daily at 03:17 UTC
- Retention: 14 days on the server
- Directory: `/root/baby0421/backups/postgres/`
- Encryption passphrase file: `/root/baby0421/deploy/backup-encryption.pass`

The backup script creates encrypted PostgreSQL custom-format dumps:

```text
/root/baby0421/backups/postgres/baby-YYYYMMDDTHHMMSSZ.dump.enc
/root/baby0421/backups/postgres/baby-YYYYMMDDTHHMMSSZ.dump.enc.sha256
```

The plaintext `.dump` is only a temporary file during the backup run. The
encrypted artifact and checksum are mode `600`.

Keep a copy of the encryption passphrase outside the server, for example in a
password manager and at:

```text
$HOME/Backups/baby0421/backup-encryption.pass
```

Do not commit, paste, or print the passphrase.

Run a manual backup:

```bash
ssh root@155.103.156.2 '/root/baby0421/deploy/backup-postgres.sh'
```

Verify the newest encrypted backup on the server:

```bash
ssh root@155.103.156.2 '
  set -eu
  cd /root/baby0421/backups/postgres
  LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
  sha256sum -c "$LATEST.sha256"
'
```

Pull encrypted backups to the Mac:

```bash
mkdir -p "$HOME/Backups/baby0421/postgres"
rsync -avz --ignore-existing \
  'root@155.103.156.2:/root/baby0421/backups/postgres/*.dump.enc*' \
  "$HOME/Backups/baby0421/postgres/"
```

Verify the newest pulled backup on macOS:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
shasum -a 256 -c "$LATEST.sha256"
```

Decrypt a pulled backup into a temporary local file:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
DECRYPTED="${LATEST%.enc}.verify.dump"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass "file:$HOME/Backups/baby0421/backup-encryption.pass" \
  -in "$LATEST" \
  -out "$DECRYPTED"
chmod 600 "$DECRYPTED"
```

Inspect the decrypted archive with the production Postgres image before trusting
the backup:

```bash
ssh root@155.103.156.2 \
  'docker exec -i baby0421-postgres pg_restore --list >/dev/null' < "$DECRYPTED"
rm -f "$DECRYPTED"
```

This workflow creates a practical off-host copy when the Mac pull command is
run. It is not object storage and it is not automatically pulled by the Mac.

## Rollback

To roll back the API, restart `baby0421-api` with a previous image tag that
still exists on the host, for example:

```bash
ROLLBACK_IMAGE="baby0421:codex-20260707073755"

ssh root@155.103.156.2 "
  set -eu
  docker rm -f baby0421-api >/dev/null
  docker run -d \
    --name baby0421-api \
    --restart unless-stopped \
    --env-file /root/baby0421/deploy/baby0421.env \
    --network baby0421-net \
    -p 127.0.0.1:3110:3110 \
    '$ROLLBACK_IMAGE' >/dev/null
  curl -fsS http://127.0.0.1:3110/health >/dev/null
"
```

Then rerun the public verification checks.

## Known Gaps

- No object-storage backup target yet; off-host protection depends on regularly
  running the documented Mac pull command.
- No alerting for backup failures, container restarts, or readiness failures.
- This is not blue/green; API replacement briefly stops the existing container.
