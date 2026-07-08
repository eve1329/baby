# Encrypted Postgres Backups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Harden the Baby production PostgreSQL backup workflow so daily dumps are encrypted, checksummed, retained on the server for 14 days, and easy to pull to the operator's Mac.

**Architecture:** Add a repo-managed raw-Docker backup script template, deploy that script to `root@155.103.156.2`, and keep the existing cron schedule. The server generates encrypted `.dump.enc` artifacts plus basename-based `.sha256` files; the Mac pulls encrypted artifacts with `rsync`, verifies checksums, decrypts locally with the same passphrase file, and inspects the dump with `pg_restore --list`.

**Tech Stack:** Bash, Docker, PostgreSQL `pg_dump`/`pg_restore`, OpenSSL AES-256-CBC with PBKDF2, `sha256sum`, `rsync`, SSH, existing raw Docker/nginx deployment documentation.

---

## File Structure

- Create `deploy/scripts/backup-postgres-raw-docker.sh`
  - Repo-managed source of truth for the production raw-Docker backup script.
  - Does not contain secrets.
  - Reads `/root/baby0421/deploy/backup-encryption.pass` by default.
- Modify `deploy/baby0421-gptch.md`
  - Document encryption passphrase handling, encrypted backup artifact format, Mac pull command, checksum verification, decryption, and restore inspection.
- Remote-only production files
  - `/root/baby0421/deploy/backup-postgres.sh` receives the script content from `deploy/scripts/backup-postgres-raw-docker.sh`.
  - `/root/baby0421/deploy/backup-encryption.pass` is created from a local Mac copy and kept mode `600`.
  - `/root/baby0421/backups/postgres/` stores `.dump.enc`, `.dump.enc.sha256`, `backup.log`, and any older plaintext `.dump` files until they age out.

## Task 1: Add Raw-Docker Encrypted Backup Script

**Files:**
- Create: `deploy/scripts/backup-postgres-raw-docker.sh`

- [ ] **Step 1: Create the script**

Create `deploy/scripts/backup-postgres-raw-docker.sh` with:

```bash
#!/usr/bin/env bash
set -euo pipefail

CONTAINER="${CONTAINER:-baby0421-postgres}"
POSTGRES_DB="${POSTGRES_DB:-baby}"
POSTGRES_USER="${POSTGRES_USER:-baby}"
BACKUP_DIR="${BACKUP_DIR:-/root/baby0421/backups/postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
PASSPHRASE_FILE="${PASSPHRASE_FILE:-/root/baby0421/deploy/backup-encryption.pass}"
OPENSSL_ITERATIONS="${OPENSSL_ITERATIONS:-200000}"

umask 077
mkdir -p "$BACKUP_DIR"

if [ ! -s "$PASSPHRASE_FILE" ]; then
  printf 'Backup encryption passphrase file is missing or empty: %s\n' "$PASSPHRASE_FILE" >&2
  exit 1
fi

if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  printf 'Postgres container not found: %s\n' "$CONTAINER" >&2
  exit 1
fi

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
plain_output="$BACKUP_DIR/${POSTGRES_DB}-${timestamp}.dump"
tmp_plain="${plain_output}.tmp"
encrypted_output="${plain_output}.enc"
tmp_encrypted="${encrypted_output}.tmp"
checksum_output="${encrypted_output}.sha256"
tmp_checksum="${checksum_output}.tmp"

cleanup_tmp() {
  rm -f "$tmp_plain" "$tmp_encrypted" "$tmp_checksum"
}
trap cleanup_tmp EXIT

docker exec -i "$CONTAINER" \
  pg_dump --format=custom --no-owner --no-acl \
  -U "$POSTGRES_USER" "$POSTGRES_DB" > "$tmp_plain"

chmod 600 "$tmp_plain"

openssl enc -aes-256-cbc -salt -pbkdf2 -iter "$OPENSSL_ITERATIONS" \
  -pass "file:$PASSPHRASE_FILE" \
  -in "$tmp_plain" \
  -out "$tmp_encrypted"

chmod 600 "$tmp_encrypted"

checksum="$(sha256sum "$tmp_encrypted" | awk '{print $1}')"
printf '%s  %s\n' "$checksum" "$(basename "$encrypted_output")" > "$tmp_checksum"
chmod 600 "$tmp_checksum"
mv "$tmp_encrypted" "$encrypted_output"
mv "$tmp_checksum" "$checksum_output"
rm -f "$tmp_plain"

find "$BACKUP_DIR" -maxdepth 1 -type f -name "${POSTGRES_DB}-*.dump.enc" -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${POSTGRES_DB}-*.dump.enc.sha256" -mtime +"$RETENTION_DAYS" -delete
find "$BACKUP_DIR" -maxdepth 1 -type f -name "${POSTGRES_DB}-*.dump" -mtime +"$RETENTION_DAYS" -delete

trap - EXIT

printf 'encrypted_backup=%s\n' "$encrypted_output"
printf 'checksum=%s\n' "$checksum_output"
```

- [ ] **Step 2: Make it executable**

Run:

```bash
chmod +x deploy/scripts/backup-postgres-raw-docker.sh
```

Expected: command exits `0`.

- [ ] **Step 3: Run syntax check**

Run:

```bash
bash -n deploy/scripts/backup-postgres-raw-docker.sh
```

Expected: command exits `0` with no output.

- [ ] **Step 4: Confirm the script contains no secrets**

Run:

```bash
rg -n 'AMAP|AUTH_TOKEN|DATABASE_URL|BEGIN .*PRIVATE|gho_|AKIA|secret|password' deploy/scripts/backup-postgres-raw-docker.sh || true
```

Expected: either no output, or only the literal non-secret variable name `PASSPHRASE_FILE` and explanatory error text.

- [ ] **Step 5: Commit script**

Run:

```bash
git add deploy/scripts/backup-postgres-raw-docker.sh
git commit -m "deploy: add encrypted postgres backup script"
```

Expected: a commit containing only `deploy/scripts/backup-postgres-raw-docker.sh`.

## Task 2: Update Deployment Documentation

**Files:**
- Modify: `deploy/baby0421-gptch.md`

- [ ] **Step 1: Update the Database Backup section**

In `deploy/baby0421-gptch.md`, replace the current `## Database Backup` section with:

````markdown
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
````

- [ ] **Step 2: Update Known Gaps**

In `deploy/baby0421-gptch.md`, change the backup-related known gap from:

```markdown
- No off-host Postgres backup replication yet.
```

to:

```markdown
- No object-storage backup target yet; off-host protection depends on regularly running the documented Mac pull command.
```

- [ ] **Step 3: Run documentation checks**

Run:

```bash
git diff --check
rg -n 'backup-encryption.pass|dump.enc|Mac pull|object-storage backup target' deploy/baby0421-gptch.md
rg -n 'gho_|AMAP_WEB_SERVICE_KEY=.*[^.]|AUTH_TOKEN_SECRET=.*[^.]|DATABASE_URL=.*[^.]' deploy/baby0421-gptch.md || true
```

Expected:

- `git diff --check` exits `0`.
- The second `rg` shows the new backup documentation lines.
- The third `rg` prints no concrete secrets.

- [ ] **Step 4: Commit documentation**

Run:

```bash
git add deploy/baby0421-gptch.md
git commit -m "docs(deploy): document encrypted postgres backups"
```

Expected: a commit containing only `deploy/baby0421-gptch.md`.

## Task 3: Install Passphrase And Deploy Script To Production

**Files:**
- Remote create/update: `/root/baby0421/deploy/backup-encryption.pass`
- Remote modify: `/root/baby0421/deploy/backup-postgres.sh`
- Remote backup: `/root/baby0421/deploy/backup-postgres.sh.bak.<timestamp>`

- [ ] **Step 1: Create local passphrase file without printing it**

Run:

```bash
mkdir -p "$HOME/Backups/baby0421"
chmod 700 "$HOME/Backups/baby0421"
if [ ! -s "$HOME/Backups/baby0421/backup-encryption.pass" ]; then
  umask 077
  openssl rand -base64 48 > "$HOME/Backups/baby0421/backup-encryption.pass"
fi
chmod 600 "$HOME/Backups/baby0421/backup-encryption.pass"
test -s "$HOME/Backups/baby0421/backup-encryption.pass"
ls -l "$HOME/Backups/baby0421/backup-encryption.pass"
```

Expected:

- The file exists.
- The mode shown by `ls -l` starts with `-rw-------`.
- The passphrase value is not printed.

- [ ] **Step 2: Upload the passphrase to production without printing it**

Run:

```bash
scp "$HOME/Backups/baby0421/backup-encryption.pass" \
  root@155.103.156.2:/root/baby0421/deploy/backup-encryption.pass.tmp

ssh root@155.103.156.2 '
  set -eu
  install -m 600 -o root -g root \
    /root/baby0421/deploy/backup-encryption.pass.tmp \
    /root/baby0421/deploy/backup-encryption.pass
  rm -f /root/baby0421/deploy/backup-encryption.pass.tmp
  test -s /root/baby0421/deploy/backup-encryption.pass
  stat -c "%a %U:%G %n" /root/baby0421/deploy/backup-encryption.pass
'
```

Expected: remote `stat` prints:

```text
600 root:root /root/baby0421/deploy/backup-encryption.pass
```

- [ ] **Step 3: Back up and replace the production script**

Run:

```bash
REMOTE_TS="$(date -u +%Y%m%dT%H%M%SZ)"
scp deploy/scripts/backup-postgres-raw-docker.sh \
  root@155.103.156.2:/root/baby0421/deploy/backup-postgres.sh.new

ssh root@155.103.156.2 "
  set -eu
  cp -p /root/baby0421/deploy/backup-postgres.sh \
    /root/baby0421/deploy/backup-postgres.sh.bak.$REMOTE_TS
  install -m 700 -o root -g root \
    /root/baby0421/deploy/backup-postgres.sh.new \
    /root/baby0421/deploy/backup-postgres.sh
  rm -f /root/baby0421/deploy/backup-postgres.sh.new
  bash -n /root/baby0421/deploy/backup-postgres.sh
  stat -c '%a %U:%G %n' /root/baby0421/deploy/backup-postgres.sh
"
```

Expected:

```text
700 root:root /root/baby0421/deploy/backup-postgres.sh
```

- [ ] **Step 4: Confirm cron still points to the same script**

Run:

```bash
ssh root@155.103.156.2 'sed -n "1,80p" /etc/cron.d/baby0421-postgres-backup'
```

Expected output still contains:

```cron
17 3 * * * root /root/baby0421/deploy/backup-postgres.sh >> /root/baby0421/backups/postgres/backup.log 2>&1
```

## Task 4: Run Manual Encrypted Backup And Remote Verification

**Files:**
- Remote create: `/root/baby0421/backups/postgres/baby-*.dump.enc`
- Remote create: `/root/baby0421/backups/postgres/baby-*.dump.enc.sha256`

- [ ] **Step 1: Run a manual backup**

Run:

```bash
ssh root@155.103.156.2 '/root/baby0421/deploy/backup-postgres.sh'
```

Expected output has both lines:

```text
encrypted_backup=/root/baby0421/backups/postgres/baby-<timestamp>.dump.enc
checksum=/root/baby0421/backups/postgres/baby-<timestamp>.dump.enc.sha256
```

- [ ] **Step 2: Verify remote files, modes, and checksum**

Run:

```bash
ssh root@155.103.156.2 '
  set -eu
  cd /root/baby0421/backups/postgres
  LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
  test -s "$LATEST"
  test -s "$LATEST.sha256"
  stat -c "%a %U:%G %n" "$LATEST" "$LATEST.sha256"
  sha256sum -c "$LATEST.sha256"
  cat "$LATEST.sha256"
'
```

Expected:

- `stat` prints mode `600` for both files.
- `sha256sum -c` prints `<filename>: OK`.
- `cat "$LATEST.sha256"` shows only a hash and the basename, not an absolute path.

- [ ] **Step 3: Verify remote decrypt and pg_restore archive inspection**

Run:

```bash
ssh root@155.103.156.2 '
  set -eu
  cd /root/baby0421/backups/postgres
  LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
  VERIFY_DUMP="${LATEST%.enc}.remote-verify.dump"
  cleanup() { rm -f "$VERIFY_DUMP"; }
  trap cleanup EXIT
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
    -pass file:/root/baby0421/deploy/backup-encryption.pass \
    -in "$LATEST" \
    -out "$VERIFY_DUMP"
  chmod 600 "$VERIFY_DUMP"
  docker exec -i baby0421-postgres pg_restore --list < "$VERIFY_DUMP" >/dev/null
'
```

Expected: command exits `0` with no output.

- [ ] **Step 4: Confirm no recent plaintext final dump was left behind by the new script**

Run:

```bash
ssh root@155.103.156.2 '
  set -eu
  cd /root/baby0421/backups/postgres
  LATEST_ENC="$(ls -1t baby-*.dump.enc | head -n 1)"
  BASE="${LATEST_ENC%.enc}"
  if [ -f "$BASE" ]; then
    printf "unexpected plaintext dump remains: %s\n" "$BASE" >&2
    exit 1
  fi
'
```

Expected: command exits `0` with no output.

## Task 5: Pull To Mac And Verify Locally

**Files:**
- Local create/update: `$HOME/Backups/baby0421/postgres/*.dump.enc`
- Local create/update: `$HOME/Backups/baby0421/postgres/*.dump.enc.sha256`

- [ ] **Step 1: Pull encrypted artifacts to the Mac**

Run:

```bash
mkdir -p "$HOME/Backups/baby0421/postgres"
chmod 700 "$HOME/Backups/baby0421/postgres"
rsync -avz --ignore-existing \
  'root@155.103.156.2:/root/baby0421/backups/postgres/*.dump.enc*' \
  "$HOME/Backups/baby0421/postgres/"
```

Expected: `rsync` exits `0` and lists copied `.dump.enc` / `.dump.enc.sha256` files or reports no new files.

- [ ] **Step 2: Verify newest pulled checksum on macOS**

Run:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
test -n "$LATEST"
shasum -a 256 -c "$LATEST.sha256"
```

Expected: `shasum` prints:

```text
baby-<timestamp>.dump.enc: OK
```

- [ ] **Step 3: Decrypt locally to a temporary verification dump**

Run:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
DECRYPTED="${LATEST%.enc}.local-verify.dump"
rm -f "$DECRYPTED"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass "file:$HOME/Backups/baby0421/backup-encryption.pass" \
  -in "$LATEST" \
  -out "$DECRYPTED"
chmod 600 "$DECRYPTED"
test -s "$DECRYPTED"
ls -l "$DECRYPTED"
```

Expected:

- `openssl` exits `0`.
- `ls -l` shows a non-empty file whose mode starts with `-rw-------`.

- [ ] **Step 4: Inspect local decrypted dump using the production Postgres container**

Run:

```bash
cd "$HOME/Backups/baby0421/postgres"
LATEST="$(ls -1t baby-*.dump.enc | head -n 1)"
DECRYPTED="${LATEST%.enc}.local-verify.dump"
ssh root@155.103.156.2 \
  'docker exec -i baby0421-postgres pg_restore --list >/dev/null' < "$DECRYPTED"
rm -f "$DECRYPTED"
```

Expected:

- `pg_restore --list` exits `0`.
- The temporary decrypted local file is removed.

## Task 6: Final Production And Git Verification

**Files:**
- Local docs/scripts already committed.
- Remote script/passphrase already installed.

- [ ] **Step 1: Verify Baby public endpoints still respond**

Run:

```bash
curl -sS --fail https://gptch.cloud/baby0421/health
curl -sS --fail https://gptch.cloud/baby0421/ready
curl -sS -o /dev/null -w 'root_status=%{http_code}\n' https://gptch.cloud/
curl -sS -o /dev/null -w 'image_status=%{http_code}\n' https://gptch.cloud/image/
```

Expected:

```text
{"status":"ok","service":"api"}
{"status":"ready","service":"api"}
root_status=200
image_status=200
```

- [ ] **Step 2: Verify remote containers and nginx**

Run:

```bash
ssh root@155.103.156.2 "
  docker ps --filter name=baby0421 --format '{{.Names}} {{.Image}} {{.Status}}'
  nginx -t
"
```

Expected:

- `baby0421-api` is running image `baby0421:codex-20260707101029-amap`.
- `baby0421-postgres` is running image `postgres:18`.
- `nginx -t` reports successful syntax.

- [ ] **Step 3: Run final local repository checks**

Run:

```bash
git diff --check
git status --short --branch
```

Expected:

- `git diff --check` exits `0`.
- `git status --short --branch` shows either a clean branch or only intended uncommitted process-state updates under `.agents`.

- [ ] **Step 4: Push implementation commits**

Run:

```bash
git push origin main
git status --short --branch
git rev-parse HEAD
git ls-remote origin refs/heads/main
```

Expected:

- Push exits `0`.
- `git status --short --branch` shows `## main...origin/main`.
- Local `HEAD` hash matches `git ls-remote origin refs/heads/main`.

## Self-Review Notes

- Spec coverage: The plan covers encrypted server backups, checksum files, 14-day retention, Mac pull, local checksum verification, decryption, `pg_restore --list` inspection, deployment docs, and no committed secrets.
- Scope: The plan does not add object storage, automated Mac scheduling, production restore, or alerting, matching the approved non-goals.
- Secret handling: The passphrase is created in `$HOME/Backups/baby0421/backup-encryption.pass`, uploaded to the server, and never printed in commands.
