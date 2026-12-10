#!/usr/bin/env bash
set -euo pipefail

# 全自建 Redis 7 RDB + AOF 持久化热备脚本（配合 redis-cli BGSAVE + LASTSAVE 轮询）

REDIS_CONTAINER="${REDIS_CONTAINER:-stownest-prod-redis}"
REDIS_PASSWORD="${REDIS_PASSWORD:?REDIS_PASSWORD is required}"
REDIS_DATA_DIR="${REDIS_DATA_DIR:-/data/stownest/redis}"
BACKUP_ROOT="${BACKUP_ROOT:-/data/stownest/backups/redis}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
OFFSITE_TARGET="${OFFSITE_TARGET:-}"
TEXTFILE_DIR="${TEXTFILE_DIR:-/data/stownest/monitoring/textfile}"

mkdir -p "$BACKUP_ROOT" "$TEXTFILE_DIR"

PREV_SAVE="$(docker exec -e REDISCLI_AUTH="$REDIS_PASSWORD" "$REDIS_CONTAINER" redis-cli LASTSAVE | tr -d '\r')"
echo "[redis-backup] Triggering BGSAVE (previous LASTSAVE=$PREV_SAVE)..."
docker exec -e REDISCLI_AUTH="$REDIS_PASSWORD" "$REDIS_CONTAINER" redis-cli BGSAVE >/dev/null

DONE=0
for _ in $(seq 1 60); do
  CURR_SAVE="$(docker exec -e REDISCLI_AUTH="$REDIS_PASSWORD" "$REDIS_CONTAINER" redis-cli LASTSAVE | tr -d '\r')"
  if [[ "$CURR_SAVE" -gt "$PREV_SAVE" ]]; then
    DONE=1
    break
  fi
  sleep 1
done

if [[ "$DONE" -ne 1 ]]; then
  echo "[redis-backup] BGSAVE did not complete within 60s" >&2
  exit 1
fi

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE="$BACKUP_ROOT/redis-${TIMESTAMP}.tar.gz"

tar -C "$REDIS_DATA_DIR" -czf "${ARCHIVE}.tmp" .
mv -f "${ARCHIVE}.tmp" "$ARCHIVE"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$ARCHIVE" > "${ARCHIVE}.sha256"
fi

if [[ -n "$OFFSITE_TARGET" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    rclone copy "$ARCHIVE" "$OFFSITE_TARGET/redis/"
  elif command -v rsync >/dev/null 2>&1; then
    rsync -az "$ARCHIVE" "$OFFSITE_TARGET/redis/"
  fi
fi

find "$BACKUP_ROOT" -type f -mtime +"$RETENTION_DAYS" -delete

TMP_METRIC="$(mktemp "${TEXTFILE_DIR}/stownest_redis_backup.XXXXXX")"
cat > "$TMP_METRIC" <<EOF
# HELP stownest_redis_backup_last_success_timestamp Unix epoch seconds of the last successful Redis backup
# TYPE stownest_redis_backup_last_success_timestamp gauge
stownest_redis_backup_last_success_timestamp $(date +%s)
EOF
chmod 644 "$TMP_METRIC"
mv -f "$TMP_METRIC" "${TEXTFILE_DIR}/stownest_redis_backup.prom"

echo "[redis-backup] PASS: $ARCHIVE"
