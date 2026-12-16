-- PKG-06 / REQ-16: 单柜级隐私可见性与白名单共享（幂等可重入）
ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS visibility VARCHAR(16) NOT NULL DEFAULT 'HOUSEHOLD';
ALTER TABLE furnitures ADD COLUMN IF NOT EXISTS created_by BIGINT REFERENCES users(id) ON DELETE SET NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'furnitures'::regclass
          AND contype = 'c'
          AND conname = 'chk_furnitures_visibility'
    ) THEN
        ALTER TABLE furnitures
            ADD CONSTRAINT chk_furnitures_visibility
            CHECK (visibility IN ('HOUSEHOLD', 'RESTRICTED'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_furnitures_hh_visibility
    ON furnitures(household_id, visibility);

CREATE TABLE IF NOT EXISTS furniture_shared_members (
    furniture_id BIGINT      NOT NULL REFERENCES furnitures(id) ON DELETE CASCADE,
    household_id BIGINT      NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id      BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (furniture_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_fsm_hh_user
    ON furniture_shared_members(household_id, user_id);

ALTER TABLE activity_logs
    ADD COLUMN IF NOT EXISTS furniture_id BIGINT REFERENCES furnitures(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_logs_hh_fur_created
    ON activity_logs(household_id, furniture_id, created_at DESC)
    WHERE household_id IS NOT NULL;
