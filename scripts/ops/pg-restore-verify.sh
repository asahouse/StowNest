#!/usr/bin/env bash
set -euo pipefail

# 全自建 PostgreSQL 17 自动恢复验证脚本：
# 1) 选取最新备份（支持 --dump 指定与 .age 解密）；
# 2) 拉起一次性隔离 PG17 + pgvector 容器；
# 3) pg_restore 全库还原并执行扩展/Flyway/核心表/HNSW SQL 断言；
# 4) 原子写入 Prometheus textfile 指标；
# 5) trap 确保无论成功失败均彻底销毁临时容器与目录。

BACKUP_ROOT="${BACKUP_ROOT:-/data/stownest/backups/postgres}"
VERIFY_IMAGE="${VERIFY_IMAGE:-pgvector/pgvector:0.8.0-pg17}"
POSTGRES_DB="${POSTGRES_DB:-stownest}"
POSTGRES_USER="${POSTGRES_USER:-stownest_verify}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-verify_ephemeral_pwd}"
TEXTFILE_DIR="${TEXTFILE_DIR:-/data/stownest/monitoring/textfile}"
ENV_LABEL="${ENV_LABEL:-prod}"
DUMP_PATH=""
ALLOW_EMPTY="false"
AGE_IDENTITY="${AGE_IDENTITY:-}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dump)
      DUMP_PATH="$2"
      shift 2
      ;;
    --allow-empty)
      ALLOW_EMPTY="true"
      shift
      ;;
    --env)
      ENV_LABEL="$2"
      shift 2
      ;;
    *)
      echo "[pg-restore-verify] Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

mkdir -p "$TEXTFILE_DIR"
VERIFY_CONTAINER="stownest-pg-verify-$(date +%s)-$$"
WORK_DIR="$(mktemp -d)"
VERIFY_SUCCEEDED=0

write_verify_metrics() {
  local status="$1"
  local ts="$2"
  local tmp_metric
  tmp_metric="$(mktemp "${TEXTFILE_DIR}/stownest_pg_restore_verify.XXXXXX")"
  cat > "$tmp_metric" <<EOF
# HELP stownest_pg_backup_verify_success 1 if latest automated pg_restore verification succeeded, 0 otherwise
# TYPE stownest_pg_backup_verify_success gauge
stownest_pg_backup_verify_success{env="${ENV_LABEL}"} ${status}
EOF
  if [[ "$status" == "1" ]]; then
    cat >> "$tmp_metric" <<EOF
# HELP stownest_pg_backup_last_success_timestamp Unix epoch seconds of latest verified backup
# TYPE stownest_pg_backup_last_success_timestamp gauge
stownest_pg_backup_last_success_timestamp ${ts}
EOF
  fi
  chmod 644 "$tmp_metric"
  mv -f "$tmp_metric" "${TEXTFILE_DIR}/stownest_pg_restore_verify.prom"
}

cleanup() {
  local rc=$?
  docker rm -f "$VERIFY_CONTAINER" >/dev/null 2>&1 || true
  rm -rf "$WORK_DIR"
  if [[ "$VERIFY_SUCCEEDED" -ne 1 ]]; then
    write_verify_metrics 0 "$(date +%s)" || true
  fi
  exit "$rc"
}
trap cleanup EXIT

if [[ -z "$DUMP_PATH" ]]; then
  DUMP_PATH="$(ls -1t "$BACKUP_ROOT"/daily/*.dump "$BACKUP_ROOT"/daily/*.dump.age 2>/dev/null | head -n 1 || true)"
fi
if [[ -z "$DUMP_PATH" || ! -f "$DUMP_PATH" ]]; then
  echo "[pg-restore-verify] No backup dump found under $BACKUP_ROOT/daily" >&2
  exit 1
fi

RESTORE_FILE="$DUMP_PATH"
if [[ "$DUMP_PATH" == *.age ]]; then
  if [[ -z "$AGE_IDENTITY" ]] || ! command -v age >/dev/null 2>&1; then
    echo "[pg-restore-verify] Encrypted .age dump requires AGE_IDENTITY and age binary" >&2
    exit 1
  fi
  RESTORE_FILE="$WORK_DIR/decrypted.dump"
  age -d -i "$AGE_IDENTITY" -o "$RESTORE_FILE" "$DUMP_PATH"
fi

echo "[pg-restore-verify] Booting ephemeral verify container '$VERIFY_CONTAINER' ($VERIFY_IMAGE)..."
docker run -d --name "$VERIFY_CONTAINER" \
  -e "POSTGRES_DB=$POSTGRES_DB" \
  -e "POSTGRES_USER=$POSTGRES_USER" \
  -e "POSTGRES_PASSWORD=$POSTGRES_PASSWORD" \
  --tmpfs /var/lib/postgresql/data:rw,noexec,nosuid \
  "$VERIFY_IMAGE" >/dev/null

READY=0
for _ in $(seq 1 30); do
  if docker exec "$VERIFY_CONTAINER" pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 2
done
if [[ "$READY" -ne 1 ]]; then
  echo "[pg-restore-verify] Ephemeral PG container did not become ready in time" >&2
  exit 1
fi

echo "[pg-restore-verify] Restoring dump: $DUMP_PATH"
docker cp "$RESTORE_FILE" "${VERIFY_CONTAINER}:/tmp/restore.dump"
docker exec "$VERIFY_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
  -c "CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;" >/dev/null
docker exec "$VERIFY_CONTAINER" pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --exit-on-error --no-owner --no-privileges /tmp/restore.dump >/dev/null

echo "[pg-restore-verify] Executing SQL integrity & HNSW assertions..."
ASSERT_SQL=$(cat <<EOF
DO \$\$
DECLARE
    ext_cnt INT;
    failed_migrations INT;
    hnsw_valid BOOLEAN;
    user_cnt BIGINT;
    hh_cnt BIGINT;
    item_cnt BIGINT;
BEGIN
    SELECT COUNT(*) INTO ext_cnt FROM pg_extension WHERE extname IN ('vector', 'pg_trgm');
    IF ext_cnt <> 2 THEN
        RAISE EXCEPTION 'Expected vector and pg_trgm extensions, found %', ext_cnt;
    END IF;

    IF to_regclass('public.flyway_schema_history') IS NOT NULL THEN
        SELECT COUNT(*) INTO failed_migrations FROM flyway_schema_history WHERE success = false;
        IF failed_migrations > 0 THEN
            RAISE EXCEPTION 'Found % failed Flyway migration(s)', failed_migrations;
        END IF;
    END IF;

    IF to_regclass('public.media_assets') IS NULL THEN
        RAISE EXCEPTION 'Missing media_assets table from V4 migration';
    END IF;

    SELECT i.indisvalid INTO hnsw_valid
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname = 'idx_items_embedding_hnsw';
    IF hnsw_valid IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'Index idx_items_embedding_hnsw is missing or invalid';
    END IF;

    SELECT COUNT(*) INTO user_cnt FROM users;
    SELECT COUNT(*) INTO hh_cnt FROM households;
    SELECT COUNT(*) INTO item_cnt FROM items;
    IF '${ALLOW_EMPTY}' <> 'true' AND (user_cnt = 0 OR hh_cnt = 0 OR item_cnt = 0) THEN
        RAISE EXCEPTION 'Core tables unexpectedly empty (users=%, households=%, items=%)', user_cnt, hh_cnt, item_cnt;
    END IF;
END
\$\$;
EOF
)

docker exec "$VERIFY_CONTAINER" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "$ASSERT_SQL" >/dev/null

VERIFY_SUCCEEDED=1
write_verify_metrics 1 "$(date +%s)"
echo "[pg-restore-verify] PASS: backup '$DUMP_PATH' restored and passed all SQL + HNSW assertions."
