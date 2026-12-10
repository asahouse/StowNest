#!/usr/bin/env bash
set -euo pipefail

# 全自建 PostgreSQL 17 逻辑热备 (+ 可选物理基线) + 校验和 + 加密 + 异机同步 + 指标打点

PG_CONTAINER="${PG_CONTAINER:-stownest-prod-postgres}"
POSTGRES_USER="${POSTGRES_USER:?POSTGRES_USER is required}"
POSTGRES_DB="${POSTGRES_DB:-stownest}"
BACKUP_ROOT="${BACKUP_ROOT:-/data/stownest/backups/postgres}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TEXTFILE_DIR="${TEXTFILE_DIR:-/data/stownest/monitoring/textfile}"
OFFSITE_TARGET="${OFFSITE_TARGET:-}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
RUN_BASEBACKUP="${RUN_BASEBACKUP:-false}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --basebackup)
      RUN_BASEBACKUP="true"
      shift
      ;;
    --container)
      PG_CONTAINER="$2"
      shift 2
      ;;
    --backup-root)
      BACKUP_ROOT="$2"
      shift 2
      ;;
    *)
      echo "[pg-backup] Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

mkdir -p "$BACKUP_ROOT/daily" "$BACKUP_ROOT/basebackup" "$TEXTFILE_DIR"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DUMP_FILE="$BACKUP_ROOT/daily/${POSTGRES_DB}-${TIMESTAMP}.dump"
FINAL_FILE="$DUMP_FILE"

write_metric() {
  local ts="$1"
  local tmp_metric
  tmp_metric="$(mktemp "${TEXTFILE_DIR}/stownest_pg_backup.XXXXXX")"
  cat > "$tmp_metric" <<EOF
# HELP stownest_pg_backup_last_success_timestamp Unix epoch seconds of the last successful PG backup
# TYPE stownest_pg_backup_last_success_timestamp gauge
stownest_pg_backup_last_success_timestamp $ts
EOF
  chmod 644 "$tmp_metric"
  mv -f "$tmp_metric" "${TEXTFILE_DIR}/stownest_pg_backup.prom"
}

echo "[pg-backup] Checking PostgreSQL readiness in container '$PG_CONTAINER'..."
docker exec "$PG_CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null

echo "[pg-backup] Creating custom-format compressed pg_dump -> $DUMP_FILE"
docker exec "$PG_CONTAINER" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -Z 6 > "${DUMP_FILE}.tmp"
if [[ ! -s "${DUMP_FILE}.tmp" ]]; then
  rm -f "${DUMP_FILE}.tmp"
  echo "[pg-backup] Generated dump file is empty!" >&2
  exit 1
fi
mv -f "${DUMP_FILE}.tmp" "$DUMP_FILE"

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$DUMP_FILE" > "${DUMP_FILE}.sha256"
fi

if [[ -n "$BACKUP_AGE_RECIPIENT" ]] && command -v age >/dev/null 2>&1; then
  echo "[pg-backup] Encrypting dump with age..."
  age -r "$BACKUP_AGE_RECIPIENT" -o "${DUMP_FILE}.age" "$DUMP_FILE"
  rm -f "$DUMP_FILE"
  FINAL_FILE="${DUMP_FILE}.age"
fi

if [[ "$RUN_BASEBACKUP" == "true" ]]; then
  BASE_DIR="$BACKUP_ROOT/basebackup/base-${TIMESTAMP}"
  mkdir -p "$BASE_DIR"
  echo "[pg-backup] Running pg_basebackup -> $BASE_DIR"
  docker exec "$PG_CONTAINER" pg_basebackup -U "$POSTGRES_USER" -D - -Ft -z -Xs > "${BASE_DIR}/base.tar.gz"
fi

if [[ -n "$OFFSITE_TARGET" ]]; then
  if command -v rclone >/dev/null 2>&1; then
    echo "[pg-backup] Syncing backup to offsite via rclone: $OFFSITE_TARGET"
    rclone copy "$FINAL_FILE" "$OFFSITE_TARGET/postgres/daily/"
  elif command -v rsync >/dev/null 2>&1; then
    echo "[pg-backup] Syncing backup to offsite via rsync: $OFFSITE_TARGET"
    rsync -az "$BACKUP_ROOT/" "$OFFSITE_TARGET/postgres/"
  fi
fi

find "$BACKUP_ROOT/daily" -type f -mtime +"$RETENTION_DAYS" -delete
write_metric "$(date +%s)"
echo "[pg-backup] PASS: $FINAL_FILE"
