package com.stownest.api.it;

import com.stownest.auth.spi.SmsCodePort;
import com.stownest.domain.util.PasswordHashUtil;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * QA 独立复验（阶段三 Wave 1 · 任务 2.2 的 reset 分支）——真实 PostgreSQL + 真实 Redis 上的
 * 找回/重置全链路。开发方自带的 {@code PasswordResetAndChangeIT} 跑在 {@code NoOpSmsCodeAdapter}
 * 之下，{@code /password/forgot} 与 {@code /password/reset} 在第一道「通道可用性」闸门即返回 503，
 * 因此「令牌单次消费 / 过期 410 / 库内只存哈希」这三条在 HTTP 层从未被真正跑到过。
 *
 * <p>本类把 {@link SmsCodePort} 替换成 {@code @MockitoBean}（模拟已接入短信供应商），从而让
 * forgot → reset 的完整路径（含 {@code password_reset_tokens} 台账的真实读写）可被断言；
 * 「NoOp 通道必须 503、不得假成功」仍由 {@code PasswordResetAndChangeIT} 用真的 NoOp Bean 覆盖，
 * 两者互补、不互相替代。
 */
@TestPropertySource(properties = {
        "stownest.rate-limit.login-ip-limit=50",
        // 本类会多次调用 forgot/reset，抬高密码端点限流阈值，避免 429 干扰功能性断言
        "stownest.rate-limit.password-forgot-per-ip=400",
        "stownest.rate-limit.password-forgot-per-account=400",
        "stownest.rate-limit.password-change-per-user=400"
})
class PasswordResetFlowWithSmsChannelIT extends AbstractStownestIT {

    private static final String SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";
    private static final String SEED_PASSWORD = "stownest123";
    private static final String NEW_PASSWORD = "Stownest456";
    private static final long DEMO_USER_ID = 1L;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    /** 模拟「已接入短信供应商」的通道，仅在本测试上下文中生效。 */
    @MockitoBean
    private SmsCodePort smsCodePort;

    @BeforeEach
    @AfterEach
    void resetFixtures() {
        jdbc.update("UPDATE users SET password_hash = ? WHERE id IN (1, 2, 3)", SEED_PASSWORD_HASH);
        jdbc.update("UPDATE users SET status = 1 WHERE id IN (1, 2, 3)");
        jdbc.update("DELETE FROM password_reset_tokens");
        clearRedisKeys("stownest:rl:login:ip:*");
        clearRedisKeys("stownest:rl:login:fail:*");
        clearRedisKeys("stownest:rl:pwd:*");
    }

    @BeforeEach
    void stubSmsChannel() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(smsCodePort.sendCode(anyString(), anyString(), anyString())).thenReturn(true);
        when(smsCodePort.verifyCode(anyString(), anyString(), anyString())).thenReturn(true);
    }

    private void clearRedisKeys(String pattern) {
        Set<String> keys = redis.keys(pattern);
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    @Test
    @DisplayName("找回：库内只存 64 位 token_hash（原始令牌只给短信通道），账号存在与否响应完全一致")
    void forgotStoresOnlyTokenHashAndNeverLeaksAccountExistence() {
        assertThat(tokenCount()).isZero();

        HttpResponse<String> existing = forgot("demo");
        assertThat(existing.statusCode()).as("forgot 响应=%s", existing.body()).isEqualTo(200);
        assertThat(json(existing).path("data").path("message").asText())
                .isEqualTo("如果账号存在，重置验证码已发送");

        // 1) 台账只落一行，且只存摘要
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT user_id, scene, token_hash, expires_at, used_at FROM password_reset_tokens");
        assertThat(rows).hasSize(1);
        Map<String, Object> row = rows.getFirst();
        assertThat(row.get("scene")).isEqualTo("PASSWORD_RESET");
        String storedHash = String.valueOf(row.get("token_hash"));
        assertThat(storedHash)
                .as("token_hash 必须是 64 位十六进制 SHA-256 摘要")
                .hasSize(64)
                .matches("[0-9a-f]{64}");
        assertThat(row.get("used_at")).isNull();

        // 2) 有效期 15 分钟
        Instant expiresAt = jdbc.queryForObject(
                "SELECT expires_at FROM password_reset_tokens", Instant.class);
        assertThat(Duration.between(Instant.now(), expiresAt).toMinutes()).isBetween(14L, 15L);

        // 3) 交给短信通道的是原始令牌，且 sha256(原始令牌) == 库内摘要（证明库内不是原文）
        ArgumentCaptor<String> rawToken = ArgumentCaptor.forClass(String.class);
        verify(smsCodePort).sendCode(eq("13800000001"), eq("PASSWORD_RESET"), rawToken.capture());
        assertThat(rawToken.getValue()).isNotBlank();
        assertThat(rawToken.getValue())
                .as("原始令牌不得等于库内摘要（否则等于明文落库）")
                .isNotEqualTo(storedHash);
        assertThat(PasswordHashUtil.sha256Hex(rawToken.getValue())).isEqualTo(storedHash);

        // 4) 表结构层面不存在任何存放原始令牌/验证码明文的列
        List<String> columns = jdbc.queryForList("""
                SELECT column_name FROM information_schema.columns
                WHERE table_name = 'password_reset_tokens' ORDER BY column_name
                """, String.class);
        assertThat(columns).containsExactly(
                "created_at", "expires_at", "id", "scene", "token_hash", "used_at", "user_id");
        assertThat(columns).noneMatch(c -> c.equalsIgnoreCase("token") || c.toLowerCase().contains("code"));

        // 5) 账号枚举：不存在的账号返回与存在账号完全相同的状态码与响应体
        HttpResponse<String> unknown = forgot("no-such-account-at-all");
        assertThat(unknown.statusCode()).isEqualTo(existing.statusCode());
        // 响应体除 timestamp 外必须逐字段一致（文案/结构/布尔位都不得泄漏账号是否存在）
        assertThat(json(unknown).path("code").asText()).isEqualTo(json(existing).path("code").asText());
        assertThat(json(unknown).path("data").path("message").asText())
                .isEqualTo(json(existing).path("data").path("message").asText());
        assertThat(json(unknown).path("data").path("sessionsRevoked").asBoolean())
                .isEqualTo(json(existing).path("data").path("sessionsRevoked").asBoolean());
        assertThat(json(unknown).path("data").toString())
                .as("data 节点整体一致（字段集合与取值零差异）")
                .isEqualTo(json(existing).path("data").toString());
        assertThat(tokenCount()).as("未知账号不得新建令牌").isEqualTo(1);
    }

    @Test
    @DisplayName("重置：验证码错误不消费令牌；成功后同一令牌再次提交必须失败（单次消费），旧密码失效")
    void resetConsumesTokenExactlyOnce() {
        assertThat(forgot("demo").statusCode()).isEqualTo(200);
        String storedHash = jdbc.queryForObject(
                "SELECT token_hash FROM password_reset_tokens", String.class);

        // 1) 验证码错误 → 400，且令牌未被消费（used_at 仍为 NULL）
        when(smsCodePort.verifyCode(anyString(), anyString(), anyString())).thenReturn(false);
        HttpResponse<String> wrongCode = reset("demo", "000000", NEW_PASSWORD);
        assertThat(wrongCode.statusCode()).as("错误验证码响应=%s", wrongCode.body()).isEqualTo(400);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM password_reset_tokens WHERE used_at IS NULL", Integer.class))
                .as("验证码错误不得消费令牌")
                .isEqualTo(1);
        assertThat(passwordHashOf(DEMO_USER_ID)).isEqualTo(SEED_PASSWORD_HASH);

        // 2) 验证码正确 → 200，密码真的被改
        when(smsCodePort.verifyCode(anyString(), anyString(), anyString())).thenReturn(true);
        HttpResponse<String> firstReset = reset("demo", "123456", NEW_PASSWORD);
        assertThat(firstReset.statusCode()).as("首次重置响应=%s", firstReset.body()).isEqualTo(200);
        assertThat(json(firstReset).path("data").path("sessionsRevoked").asBoolean()).isTrue();
        String hashAfterReset = passwordHashOf(DEMO_USER_ID);
        assertThat(hashAfterReset).startsWith("$argon2id$");
        assertThat(PasswordHashUtil.matches(NEW_PASSWORD, hashAfterReset)).isTrue();
        assertThat(PasswordHashUtil.matches(SEED_PASSWORD, hashAfterReset)).isFalse();
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM password_reset_tokens WHERE used_at IS NULL", Integer.class))
                .as("消费后不得残留未使用令牌")
                .isZero();
        assertThat(jdbc.queryForObject(
                "SELECT token_hash FROM password_reset_tokens ORDER BY id DESC LIMIT 1", String.class))
                .as("消费只是置位 used_at，摘要不被改写")
                .isEqualTo(storedHash);

        // 3) 用同一令牌/验证码再次提交 → 400（单次消费），密码不变
        HttpResponse<String> replay = reset("demo", "123456", "Stownest789");
        assertThat(replay.statusCode())
                .as("同一令牌第二次提交必须失败，响应=%s", replay.body())
                .isEqualTo(400);
        assertThat(json(replay).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(passwordHashOf(DEMO_USER_ID))
                .as("重放不得再次改写密码哈希")
                .isEqualTo(hashAfterReset);
        assertThat(PasswordHashUtil.matches(NEW_PASSWORD, passwordHashOf(DEMO_USER_ID))).isTrue();
    }

    @Test
    @DisplayName("重置：令牌过期返回 410 PASSWORD_RESET_TOKEN_EXPIRED，且不改密码")
    void resetRejectsExpiredTokenWith410() {
        assertThat(forgot("demo").statusCode()).isEqualTo(200);
        jdbc.update("UPDATE password_reset_tokens SET expires_at = NOW() - INTERVAL '1 minute'");

        HttpResponse<String> expired = reset("demo", "123456", NEW_PASSWORD);

        assertThat(expired.statusCode()).as("过期令牌响应=%s", expired.body()).isEqualTo(410);
        assertThat(json(expired).path("code").asText()).isEqualTo("PASSWORD_RESET_TOKEN_EXPIRED");
        assertThat(passwordHashOf(DEMO_USER_ID)).isEqualTo(SEED_PASSWORD_HASH);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM password_reset_tokens WHERE used_at IS NULL", Integer.class))
                .as("过期失败不得消费令牌")
                .isEqualTo(1);
    }

    private HttpResponse<String> forgot(String account) {
        return http("POST", "/api/v1/auth/password/forgot", null,
                writeJson(Map.of("account", account)));
    }

    private HttpResponse<String> reset(String account, String code, String newPassword) {
        return http("POST", "/api/v1/auth/password/reset", null,
                writeJson(Map.of("account", account, "code", code, "newPassword", newPassword)));
    }

    private String passwordHashOf(long userId) {
        return jdbc.queryForObject("SELECT password_hash FROM users WHERE id = ?", String.class, userId);
    }

    private int tokenCount() {
        Integer count = jdbc.queryForObject("SELECT count(*) FROM password_reset_tokens", Integer.class);
        return count == null ? 0 : count;
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
