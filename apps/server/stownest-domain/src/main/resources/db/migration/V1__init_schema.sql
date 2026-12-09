-- StowNest Phase 0 Schema: 5-Layer Spatial Model + Multi-Household RBAC + pgvector Semantic Search
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 1. 跨端用户账号表（支持 Android / iOS / Web 多端共享同一 userId）
CREATE TABLE users (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64)  NOT NULL UNIQUE,
    phone           VARCHAR(32),
    email           VARCHAR(128),
    nickname        VARCHAR(64)  NOT NULL,
    avatar_bg       VARCHAR(16)  NOT NULL DEFAULT '#D46B43',
    password_hash   VARCHAR(128) NOT NULL,
    status          SMALLINT     NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- 2. 屋企表（每个账号默认拥有自己的屋企，也可受邀加入其他账号名下屋企）
CREATE TABLE households (
    id                BIGSERIAL PRIMARY KEY,
    name              VARCHAR(64) NOT NULL,
    owner_user_id     BIGINT      NOT NULL REFERENCES users(id),
    snapshot_version  INT         NOT NULL DEFAULT 1,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 屋企交叉成员关系表（N:M 权限矩阵核心）
CREATE TABLE household_members (
    id              BIGSERIAL PRIMARY KEY,
    household_id    BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id         BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role            VARCHAR(16) NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER')),
    display_name    VARCHAR(64) NOT NULL,
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_household_user UNIQUE (household_id, user_id)
);
CREATE INDEX idx_hm_user ON household_members(user_id);

-- 4. 屋企邀请码表
CREATE TABLE household_invites (
    id              BIGSERIAL PRIMARY KEY,
    household_id    BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    invite_code     VARCHAR(16) NOT NULL UNIQUE,
    default_role    VARCHAR(16) NOT NULL DEFAULT 'MEMBER',
    created_by      BIGINT      NOT NULL REFERENCES users(id),
    expires_at      TIMESTAMPTZ NOT NULL,
    max_uses        INT         NOT NULL DEFAULT 10,
    used_count      INT         NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. 房间表（驱动左侧竖向阻尼滑块）
CREATE TABLE rooms (
    id              BIGSERIAL PRIMARY KEY,
    household_id    BIGINT       NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    code            VARCHAR(32)  NOT NULL,
    name            VARCHAR(64)  NOT NULL,
    area_sqm        NUMERIC(6,2) NOT NULL DEFAULT 12.00,
    width_m         NUMERIC(5,2) NOT NULL DEFAULT 5.00,
    depth_m         NUMERIC(5,2) NOT NULL DEFAULT 4.50,
    sort_order      INT          NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_rooms_household_sort ON rooms(household_id, sort_order);

-- 6. 参数化家具表
CREATE TABLE furnitures (
    id              BIGSERIAL PRIMARY KEY,
    household_id    BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    room_id         BIGINT      NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    name            VARCHAR(96) NOT NULL,
    short_name      VARCHAR(32) NOT NULL,
    subtitle        VARCHAR(128),
    template_type   VARCHAR(32) NOT NULL,
    pos_json        JSONB       NOT NULL,
    size_json       JSONB       NOT NULL,
    rotation_y      INT         NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_furnitures_household_room ON furnitures(household_id, room_id);

-- 7. 储物分层 / 抽屉 / 嵌套收纳盒表（支持 parent_id 嵌套）
CREATE TABLE compartments (
    id                BIGSERIAL PRIMARY KEY,
    household_id      BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    furniture_id      BIGINT      NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE,
    parent_id         BIGINT      REFERENCES compartments(id) ON DELETE CASCADE,
    name              VARCHAR(64) NOT NULL,
    kind              VARCHAR(24) NOT NULL DEFAULT 'drawer',
    local_offset_json JSONB       NOT NULL,
    size_json         JSONB       NOT NULL,
    slide_dir_json    JSONB       NOT NULL,
    sort_order        INT         NOT NULL DEFAULT 0
);
CREATE INDEX idx_compartments_household_fur ON compartments(household_id, furniture_id);

-- 8. 物品表（含绝对日期 expire_at、拿走状态、乐观锁 version 与 pgvector 向量）
CREATE TABLE items (
    id               BIGSERIAL PRIMARY KEY,
    household_id     BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    compartment_id   BIGINT      NOT NULL REFERENCES compartments(id) ON DELETE CASCADE,
    name             VARCHAR(128) NOT NULL,
    category         VARCHAR(32)  NOT NULL,
    icon             VARCHAR(32)  NOT NULL DEFAULT 'package',
    quantity         INT          NOT NULL DEFAULT 1,
    expire_at        DATE,
    seasonal         BOOLEAN      NOT NULL DEFAULT FALSE,
    photo_url        VARCHAR(512),
    ai_bbox_json     JSONB,
    taken_by_user_id BIGINT       REFERENCES users(id),
    taken_at         TIMESTAMPTZ,
    updated_by       BIGINT       NOT NULL REFERENCES users(id),
    version          INT          NOT NULL DEFAULT 1,
    embedding        VECTOR(1024),
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_items_household_comp ON items(household_id, compartment_id);
CREATE INDEX idx_items_household_expire ON items(household_id, expire_at) WHERE expire_at IS NOT NULL;
CREATE INDEX idx_items_name_trgm ON items USING GIN (name gin_trgm_ops);
-- 二期接入真实 1024 维 Embedding 后可开启 HNSW 索引：
-- CREATE INDEX idx_items_embedding_hnsw ON items USING hnsw (embedding vector_cosine_ops);

-- 9. 家庭动态流表
CREATE TABLE activity_logs (
    id              BIGSERIAL PRIMARY KEY,
    household_id    BIGINT       NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    actor_user_id   BIGINT       NOT NULL REFERENCES users(id),
    actor_name      VARCHAR(64)  NOT NULL,
    action_type     VARCHAR(32)  NOT NULL,
    summary         VARCHAR(255) NOT NULL,
    location_label  VARCHAR(128) NOT NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_logs_household_created ON activity_logs(household_id, created_at DESC);
