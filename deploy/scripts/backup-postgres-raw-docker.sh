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
