#!/usr/bin/env bash
set -euo pipefail

COMPOSE_FILE="${COMPOSE_FILE:-deploy/docker-compose.example.yml}"
PROJECT_NAME="${PROJECT_NAME:-baby}"
BACKUP_DIR="${BACKUP_DIR:-deploy/backups}"
POSTGRES_DB="${POSTGRES_DB:-baby}"
POSTGRES_USER="${POSTGRES_USER:-baby}"

umask 077
mkdir -p "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
output="${BACKUP_DIR}/${POSTGRES_DB}-${timestamp}.dump"
tmp_output="${output}.tmp"

cleanup_tmp() {
  rm -f "$tmp_output"
}

trap cleanup_tmp EXIT

docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" exec -T postgres \
  pg_dump --format=custom --no-owner --no-acl \
  -U "$POSTGRES_USER" "$POSTGRES_DB" > "$tmp_output"

mv "$tmp_output" "$output"
trap - EXIT

printf '%s\n' "$output"
