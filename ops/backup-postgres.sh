#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

backup_dir="${1:-${BACKUP_DIR:-./backups}}"
mkdir -p "$backup_dir"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
temporary_file="$(mktemp "$backup_dir/.deployhub-${timestamp}.XXXXXX")"
final_file="$backup_dir/deployhub-${timestamp}.dump"
trap 'rm -f "$temporary_file"' EXIT

docker compose exec -T postgres pg_dump \
  --format=custom \
  --no-owner \
  --no-acl \
  --username=deployhub \
  --dbname=deployhub > "$temporary_file"

if [[ ! -s "$temporary_file" ]]; then
  echo "Database backup is empty; refusing to publish it." >&2
  exit 1
fi

chmod 600 "$temporary_file"
mv "$temporary_file" "$final_file"
trap - EXIT
printf 'Created PostgreSQL backup: %s\n' "$final_file"
