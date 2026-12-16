-- SpaceBuilder Phase B-1（Q10）：空间布局来源标识 layout_source
-- 背景：M3「拍照估算」/ M4「真 3D 扫描」产出同构 LayoutDraft 后，仍需进入「搭空间」精修并走现有
--   rooms / furnitures CRUD 落库。来源标识表示「当前几何值的最后写入来源」：
--     * MANUAL    —— 手动搭建 / 手动修正（缺省）；
--     * ESTIMATED —— M3 拍照估算导入且用户未改该实体；
--     * SCANNED   —— M4 真 3D 扫描导入且用户未改该实体。
-- 口径：
--   * 仅新增可空加法列（NULL 视为 MANUAL，读侧统一归一为 MANUAL），不改任何既有列/约束；
--   * 迁移号固定为 V9（SpaceBuilder layoutSource）；PKG-06 单柜隐私顺延 V10、物品别名顺延 V11；
--   * 幂等可重入：ADD COLUMN IF NOT EXISTS / 约束存在性判断 / 历史行回填均不写死一次性状态；
--   * 不动 items、compartments（来源标识只到房间级与家具级）。
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS layout_source VARCHAR(16) DEFAULT 'MANUAL';
ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS layout_source VARCHAR(16) DEFAULT 'MANUAL';

COMMENT ON COLUMN rooms.layout_source IS
    '房间尺寸来源（SpaceBuilder V9）：MANUAL=手动 / ESTIMATED=拍照估算 / SCANNED=3D 扫描；NULL 视为 MANUAL';
COMMENT ON COLUMN furnitures.layout_source IS
    '家具摆放与尺寸来源（SpaceBuilder V9）：MANUAL=手动 / ESTIMATED=拍照估算 / SCANNED=3D 扫描；NULL 视为 MANUAL';

-- 历史行回填：V1~V8 期间写入的房间/家具没有来源概念，一律按 MANUAL 落值（列仍保持可空）。
UPDATE rooms SET layout_source = 'MANUAL' WHERE layout_source IS NULL;
UPDATE furnitures SET layout_source = 'MANUAL' WHERE layout_source IS NULL;

-- 枚举约束：只允许三个取值（NULL 仍合法，读侧归一为 MANUAL），非法值由数据库兜底拒绝。
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'rooms'::regclass
          AND contype = 'c'
          AND conname = 'ck_rooms_layout_source'
    ) THEN
        ALTER TABLE rooms
            ADD CONSTRAINT ck_rooms_layout_source
            CHECK (layout_source IS NULL OR layout_source IN ('MANUAL', 'ESTIMATED', 'SCANNED'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'furnitures'::regclass
          AND contype = 'c'
          AND conname = 'ck_furnitures_layout_source'
    ) THEN
        ALTER TABLE furnitures
            ADD CONSTRAINT ck_furnitures_layout_source
            CHECK (layout_source IS NULL OR layout_source IN ('MANUAL', 'ESTIMATED', 'SCANNED'));
    END IF;
END $$;
