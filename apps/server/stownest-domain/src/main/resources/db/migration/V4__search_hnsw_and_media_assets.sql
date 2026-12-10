-- PR-A2 / ARCH-04 & ARCH-05: 启用 HNSW 向量索引、Embedding 版本追踪、高频复合索引与媒体资产引用台账
-- 兼容 V1__init_schema.sql + db/devdata/V2__seed_demo_data.sql + V3__security_and_auth_hardening.sql

-- 1. 启用 pgvector HNSW 余弦相似度索引
CREATE INDEX IF NOT EXISTS idx_items_embedding_hnsw
    ON items USING hnsw (embedding vector_cosine_ops)
    WITH (m = 16, ef_construction = 64);

-- 2. Embedding 模型版本追踪与缺失向量局部索引（支撑异步回填与幂等定时补偿）
ALTER TABLE items ADD COLUMN IF NOT EXISTS embedding_model_version VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_items_missing_embedding
    ON items (household_id, id) WHERE embedding IS NULL;

CREATE INDEX IF NOT EXISTS idx_items_embedding_version
    ON items (embedding_model_version, id);

-- 3. 高频查询复合索引与类别三元组索引（注意：items 表以 taken_by_user_id / seasonal / expire_at 表达物品状态）
CREATE INDEX IF NOT EXISTS idx_items_household_comp
    ON items (household_id, compartment_id);

CREATE INDEX IF NOT EXISTS idx_items_household_expire
    ON items (household_id, expire_at) WHERE expire_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_items_household_taken
    ON items (household_id, taken_by_user_id) WHERE taken_by_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_items_household_seasonal
    ON items (household_id, id DESC) WHERE seasonal = TRUE;

CREATE INDEX IF NOT EXISTS idx_items_category_trgm
    ON items USING GIN (category gin_trgm_ops);

-- 4. 媒体资产引用台账表（支撑 RustFS/S3 三段式孤儿对象 GC 与 72h PITR 宽限期清理）
CREATE TABLE IF NOT EXISTS media_assets (
    id              BIGSERIAL    PRIMARY KEY,
    object_key      VARCHAR(512) NOT NULL UNIQUE,
    household_id    BIGINT       NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    ref_item_id     BIGINT       REFERENCES items(id) ON DELETE SET NULL,
    content_type    VARCHAR(64),
    content_length  BIGINT,
    status          VARCHAR(16)  NOT NULL DEFAULT 'TMP'
                                 CHECK (status IN ('TMP', 'ACTIVE', 'DELETED')),
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    confirmed_at    TIMESTAMPTZ,
    deleted_at      TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_media_assets_household_status
    ON media_assets (household_id, status, created_at);

CREATE INDEX IF NOT EXISTS idx_media_assets_ref_item
    ON media_assets (household_id, ref_item_id) WHERE ref_item_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_media_assets_tmp_gc
    ON media_assets (created_at) WHERE status = 'TMP';

CREATE INDEX IF NOT EXISTS idx_media_assets_deleted_gc
    ON media_assets (deleted_at) WHERE status = 'DELETED' AND deleted_at IS NOT NULL;
