#!/usr/bin/env bash
set -euo pipefail

# 全自建 RustFS/S3 confirmed/ 媒体增量异机备份脚本（基于 S3 协议镜像，避免热写底层文件撕裂）

S3_ENDPOINT="${S3_ENDPOINT:-http://127.0.0.1:9000}"
S3_BUCKET="${S3_BUCKET:-stownest-media}"
MINIO_ROOT_USER="${MINIO_ROOT_USER:?MINIO_ROOT_USER is required}"
MINIO_ROOT_PASSWORD="${MINIO_ROOT_PASSWORD:?MINIO_ROOT_PASSWORD is required}"
BACKUP_DEST="${BACKUP_DEST:-/data/stownest/backups/rustfs}"
TEXTFILE_DIR="${TEXTFILE_DIR:-/data/stownest/monitoring/textfile}"
SYNC_PREFIX="${SYNC_PREFIX:-confirmed}"

mkdir -p "$BACKUP_DEST" "$TEXTFILE_DIR"

if command -v rclone >/dev/null 2>&1; then
  echo "[rustfs-backup] Syncing s3://${S3_BUCKET}/${SYNC_PREFIX} -> ${BACKUP_DEST}/${SYNC_PREFIX} via rclone"
  export RCLONE_CONFIG_STOWNEST_TYPE="s3"
  export RCLONE_CONFIG_STOWNEST_PROVIDER="Other"
  export RCLONE_CONFIG_STOWNEST_ACCESS_KEY_ID="$MINIO_ROOT_USER"
  export RCLONE_CONFIG_STOWNEST_SECRET_ACCESS_KEY="$MINIO_ROOT_PASSWORD"
  export RCLONE_CONFIG_STOWNEST_ENDPOINT="$S3_ENDPOINT"
  export RCLONE_CONFIG_STOWNEST_FORCE_PATH_STYLE="true"
  rclone sync "stownest:${S3_BUCKET}/${SYNC_PREFIX}" "${BACKUP_DEST}/${SYNC_PREFIX}" --fast-list
elif command -v mc >/dev/null 2>&1; then
  echo "[rustfs-backup] Mirroring ${S3_BUCKET}/${SYNC_PREFIX} -> ${BACKUP_DEST}/${SYNC_PREFIX} via mc"
  mc alias set stownest_src "$S3_ENDPOINT" "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
  mc mirror --preserve --overwrite "stownest_src/${S3_BUCKET}/${SYNC_PREFIX}" "${BACKUP_DEST}/${SYNC_PREFIX}"
else
  echo "[rustfs-backup] Neither 'rclone' nor 'mc' is installed" >&2
  exit 1
fi

TMP_METRIC="$(mktemp "${TEXTFILE_DIR}/stownest_s3_backup.XXXXXX")"
cat > "$TMP_METRIC" <<EOF
# HELP stownest_s3_backup_last_success_timestamp Unix epoch seconds of the last successful RustFS media backup
# TYPE stownest_s3_backup_last_success_timestamp gauge
stownest_s3_backup_last_success_timestamp $(date +%s)
EOF
chmod 644 "$TMP_METRIC"
mv -f "$TMP_METRIC" "${TEXTFILE_DIR}/stownest_s3_backup.prom"

echo "[rustfs-backup] PASS: ${S3_BUCKET}/${SYNC_PREFIX} synced to ${BACKUP_DEST}/${SYNC_PREFIX}"
