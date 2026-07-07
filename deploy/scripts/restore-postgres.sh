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

if [ "${CONFIRM_RESTORE:-}" != "$POSTGRES_DB" ]; then
  printf 'Refusing to restore into database "%s" without explicit confirmation.\n' "$POSTGRES_DB" >&2
  printf 'Set CONFIRM_RESTORE=%s to overwrite objects in the target database.\n' "$POSTGRES_DB" >&2
  exit 2
fi

docker compose -p "$PROJECT_NAME" -f "$COMPOSE_FILE" exec -T postgres \
  pg_restore --clean --if-exists --no-owner --no-acl \
  -U "$POSTGRES_USER" -d "$POSTGRES_DB" < "$backup_file"
