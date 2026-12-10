-- PKG-02 (Stage 3): 家庭邀请码撤销闭环
-- - 只新增一列 revoked_at：撤销状态与过期/次数上限解耦，便于「已过期/已撤销」幂等返回；
-- - 撤销是软状态（不删除行），保留 created_by / used_count 供管理端审计与前端剩余次数展示；
-- - 与既有 expires_at / used_count < max_uses 判定共同构成兑换准入条件。
ALTER TABLE household_invites ADD COLUMN revoked_at TIMESTAMPTZ;

CREATE INDEX idx_hi_household_active ON household_invites(household_id, revoked_at, expires_at);
