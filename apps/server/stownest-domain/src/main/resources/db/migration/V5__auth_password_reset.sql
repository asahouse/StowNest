-- PKG-01 (Stage 3 Wave 1): 密码找回/重置一次性令牌台账
-- - 原始重置令牌只交给短信通道，库内仅保存 SHA-256 十六进制摘要（64 字符）；
-- - 令牌 15 分钟有效、单次消费（used_at 置位后不可复用）；
-- - 不落任何密码/验证码明文，重置流程与短信通道能力解耦。
CREATE TABLE password_reset_tokens (
    id          BIGSERIAL    PRIMARY KEY,
    user_id     BIGINT       NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scene       VARCHAR(32)  NOT NULL,
    token_hash  VARCHAR(64)  NOT NULL,
    expires_at  TIMESTAMPTZ  NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX uk_prt_token_hash ON password_reset_tokens(token_hash);
CREATE INDEX idx_prt_user_scene ON password_reset_tokens(user_id, scene, expires_at);
