-- StowNest Performance Seed: 10 Households / 50 Rooms / 300 Furnitures / 600 Compartments / 5,000 Items + VECTOR(1024)
-- Idempotent against V2__seed_demo_data.sql (uses IDs >= 2001 / 9001 / 20101 / 21001 / 220001 / 30001)

BEGIN;

-- 1. 10 Perf Test Users (password: stownest123)
INSERT INTO users (id, username, phone, email, nickname, avatar_bg, password_hash, status)
SELECT
    9000 + i,
    'perf_user_' || i,
    '1390000' || LPAD(i::text, 4, '0'),
    'perf' || i || '@stownest.local',
    '压测成员' || i,
    '#556D85',
    '093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5',
    1
FROM generate_series(1, 10) AS s(i)
ON CONFLICT (id) DO NOTHING;

-- 2. 10 Households (2001..2010)
INSERT INTO households (id, name, owner_user_id, snapshot_version)
SELECT
    2000 + i,
    '压测屋企-' || i,
    9000 + i,
    1
FROM generate_series(1, 10) AS s(i)
ON CONFLICT (id) DO NOTHING;

-- 3. Household Memberships (perf_user_i = OWNER, demo user 1 = MEMBER)
INSERT INTO household_members (id, household_id, user_id, role, display_name)
SELECT
    9000 + i,
    2000 + i,
    9000 + i,
    'OWNER',
    '压测成员' || i
FROM generate_series(1, 10) AS s(i)
ON CONFLICT (id) DO NOTHING;

INSERT INTO household_members (id, household_id, user_id, role, display_name)
SELECT
    9100 + i,
    2000 + i,
    1,
    'MEMBER',
    '我'
FROM generate_series(1, 10) AS s(i)
ON CONFLICT (household_id, user_id) DO NOTHING;

-- 4. 50 Rooms (5 per household: 20101..20150)
INSERT INTO rooms (id, household_id, code, name, area_sqm, width_m, depth_m, sort_order)
SELECT
    20100 + ((h - 1) * 5 + r),
    2000 + h,
    'perf_room_' || h || '_' || r,
    (ARRAY['主卧', '客厅', '厨房', '书房', '阳台'])[r],
    14.50,
    5.00,
    4.50,
    r - 1
FROM generate_series(1, 10) AS h
CROSS JOIN generate_series(1, 5) AS r
ON CONFLICT (id) DO NOTHING;

-- 5. 300 Furnitures (6 per room: 21001..21300)
INSERT INTO furnitures (id, household_id, room_id, name, short_name, subtitle, template_type, pos_json, size_json, rotation_y)
SELECT
    21000 + ((r_idx - 1) * 6 + f),
    2000 + ((r_idx - 1) / 5) + 1,
    20100 + r_idx,
    '压测柜体-' || r_idx || '-' || f,
    '柜体' || f,
    '压测参数化家具',
    (ARRAY['wardrobe_tall', 'drawer_unit', 'bed_storage', 'desk', 'low_console', 'wall_cabinet'])[f],
    jsonb_build_array((f - 3) * 0.8, 0.65, -1.5),
    jsonb_build_array(1.2, 1.4, 0.65),
    CASE WHEN f = 5 THEN 180 ELSE 0 END
FROM generate_series(1, 50) AS r_idx
CROSS JOIN generate_series(1, 6) AS f
ON CONFLICT (id) DO NOTHING;

-- 6. 600 Compartments (2 per furniture: 220001..220600)
INSERT INTO compartments (id, household_id, furniture_id, parent_id, name, kind, local_offset_json, size_json, slide_dir_json, sort_order)
SELECT
    220000 + ((f_idx - 1) * 2 + c),
    2000 + (((f_idx - 1) / 30) + 1),
    21000 + f_idx,
    NULL,
    CASE WHEN c = 1 THEN '上层抽屉' ELSE '下层抽屉' END,
    'drawer',
    jsonb_build_array(0, CASE WHEN c = 1 THEN 0.24 ELSE -0.24 END, 0.02),
    jsonb_build_array(1.0, 0.36, 0.54),
    jsonb_build_array(0, 0, 0.45),
    c - 1
FROM generate_series(1, 300) AS f_idx
CROSS JOIN generate_series(1, 2) AS c
ON CONFLICT (id) DO NOTHING;

-- 7. Generate 5,000 Items (30001..35000) with deterministic normalized 1024-dim VECTOR(1024)
CREATE TEMP TABLE tmp_perf_vectors (
    bucket_id INT PRIMARY KEY,
    vec VECTOR(1024) NOT NULL
) ON COMMIT DROP;

INSERT INTO tmp_perf_vectors (bucket_id, vec)
SELECT
    b,
    (
        '[' || (
            SELECT string_agg(
                ROUND((SIN((b * 13 + dim) * 0.173) / SQRT(512.0))::numeric, 6)::text,
                ','
                ORDER BY dim
            )
            FROM generate_series(1, 1024) AS dim
        ) || ']'
    )::vector(1024)
FROM generate_series(0, 49) AS b;

INSERT INTO items (
    id, household_id, compartment_id, name, category, icon, quantity,
    expire_at, seasonal, taken_by_user_id, updated_by, version, embedding
)
SELECT
    30000 + item_idx,
    2000 + (((comp_idx - 1) / 60) + 1),
    220000 + comp_idx,
    (ARRAY['布洛芬缓释胶囊', '五号碱性电池', '长款防风羽绒服', '露营强光手电', '低筋烘焙面粉', '挂耳咖啡礼盒', '防水创可贴', '备用数据线'])[1 + (item_idx % 8)] || ' #' || item_idx,
    (ARRAY['药品', '数码', '冬装', '工具', '烘焙', '饮品', '日用', '配件'])[1 + (item_idx % 8)],
    (ARRAY['pill', 'battery-charging', 'shirt', 'sparkles', 'wheat', 'coffee', 'bandage', 'wrench'])[1 + (item_idx % 8)],
    1 + (item_idx % 4),
    CASE WHEN item_idx % 3 = 0 THEN CURRENT_DATE + ((item_idx % 45) - 5) ELSE NULL END,
    (item_idx % 5 = 0),
    NULL,
    9000 + (((comp_idx - 1) / 60) + 1),
    1,
    v.vec
FROM (
    SELECT
        item_idx,
        1 + ((item_idx - 1) % 600) AS comp_idx
    FROM generate_series(1, 5000) AS item_idx
) AS items_src
JOIN tmp_perf_vectors v ON v.bucket_id = (items_src.item_idx % 50)
ON CONFLICT (id) DO NOTHING;

-- 8. Enable HNSW cosine similarity index for 5k vector benchmark
CREATE INDEX IF NOT EXISTS idx_items_embedding_hnsw
    ON items USING hnsw (embedding vector_cosine_ops);

-- 9. Synchronize sequences across all 9 tables
SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1));
SELECT setval(pg_get_serial_sequence('households', 'id'), COALESCE((SELECT MAX(id) FROM households), 1));
SELECT setval(pg_get_serial_sequence('household_members', 'id'), COALESCE((SELECT MAX(id) FROM household_members), 1));
SELECT setval(pg_get_serial_sequence('household_invites', 'id'), COALESCE((SELECT MAX(id) FROM household_invites), 1));
SELECT setval(pg_get_serial_sequence('rooms', 'id'), COALESCE((SELECT MAX(id) FROM rooms), 1));
SELECT setval(pg_get_serial_sequence('furnitures', 'id'), COALESCE((SELECT MAX(id) FROM furnitures), 1));
SELECT setval(pg_get_serial_sequence('compartments', 'id'), COALESCE((SELECT MAX(id) FROM compartments), 1));
SELECT setval(pg_get_serial_sequence('items', 'id'), COALESCE((SELECT MAX(id) FROM items), 1));
SELECT setval(pg_get_serial_sequence('activity_logs', 'id'), COALESCE((SELECT MAX(id) FROM activity_logs), 1));

ANALYZE items;
COMMIT;
