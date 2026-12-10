-- PKG-02 (Stage 3): 解散屋企后保留审计留痕（PO 定方案 A）
-- - household_id 放开 NOT NULL，外键由 ON DELETE CASCADE 改为 ON DELETE SET NULL：
--   解散时审计行不再被级联删除，只是失去「当前归属」，便于事后取证；
-- - 新增 household_ref_id（不加外键、可空）记录审计发生时的屋企 id，
--   配合 (household_ref_id, created_at DESC) 索引支持「按原屋企 id 倒查」；
-- - 可重复执行：DROP NOT NULL / ADD COLUMN / CREATE INDEX 均为幂等写法，
--   外键通过 pg_constraint 发现真实约束名后再替换（不硬编码 activity_logs_household_id_fkey）。
ALTER TABLE activity_logs ALTER COLUMN household_id DROP NOT NULL;

ALTER TABLE activity_logs ADD COLUMN IF NOT EXISTS household_ref_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_logs_household_ref ON activity_logs(household_ref_id, created_at DESC);

-- 历史行回填：V1~V6 期间写入的审计行 household_id 必不为空，直接对齐即可。
UPDATE activity_logs SET household_ref_id = household_id
WHERE household_ref_id IS NULL AND household_id IS NOT NULL;

DO $$
DECLARE
    existing_fk text;
BEGIN
    -- 1) 找到 household_id 上现存的外键（V1 建表时是 activity_logs_household_id_fkey，不硬编码）。
    SELECT c.conname INTO existing_fk
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'activity_logs'::regclass
      AND c.contype = 'f'
      AND a.attname = 'household_id'
    LIMIT 1;

    IF existing_fk IS NOT NULL THEN
        EXECUTE format('ALTER TABLE activity_logs DROP CONSTRAINT %I', existing_fk);
    END IF;

    -- 2) 换成 ON DELETE SET NULL（解散屋企只置空归属，不删审计行）。
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'activity_logs'::regclass
          AND contype = 'f'
          AND conname = 'fk_activity_logs_household_id'
    ) THEN
        ALTER TABLE activity_logs
            ADD CONSTRAINT fk_activity_logs_household_id
            FOREIGN KEY (household_id) REFERENCES households(id) ON DELETE SET NULL;
    END IF;
END $$;
