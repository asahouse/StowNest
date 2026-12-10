package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;

import java.net.http.HttpResponse;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PKG-01 密码改密 / 找回 / 重置的真实 HTTP 集成测试（真 PostgreSQL + 真 Redis）。
 *
 * <p>容器内注册的是 {@code NoOpSmsCodeAdapter}（未接入短信供应商），因此找回密码必须
 * 明确返回 {@code SMS_CHANNEL_UNAVAILABLE}，绝不能返回“已发送”假成功；
 * 改密/重置成功后必须吊销该账号全部会话。
 */
@TestPropertySource(properties = {
        // 本类需要多次真实登录（改密前双设备 + 改密后旧/新密码各一次），抬高 IP 登录阈值避免 429 干扰断言
        "stownest.rate-limit.login-ip-limit=50"
})
class PasswordResetAndChangeIT extends AbstractStownestIT {

    /** devdata 种子密码（stownest-salt-v1:stownest123 的 SHA-256），测试结束后必须还原。 */
    private static final String SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    @BeforeEach
    @AfterEach
    void resetFixtures() {
        jdbc.update("UPDATE users SET password_hash = ? WHERE id IN (1, 2, 3)", SEED_PASSWORD_HASH);
        jdbc.update("DELETE FROM password_reset_tokens");
        clearRedisKeys("stownest:rl:login:ip:*");
        clearRedisKeys("stownest:rl:login:fail:*");
        clearRedisKeys("stownest:rl:pwd:*");
    }

    private void clearRedisKeys(String pattern) {
        Set<String> keys = redis.keys(pattern);
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    private HttpResponse<String> postJson(String path, String token, Object body) {
        return http("POST", path, token, writeJson(body));
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private String loginAndGetToken(String username, String password) {
        HttpResponse<String> res = postJson("/api/v1/auth/login", null,
                Map.of("username", username, "password", password, "deviceType", "WEB"));
        assertThat(res.statusCode()).as("login %s body=%s", username, res.body()).isEqualTo(200);
        return json(res).path("data").path("token").asText();
    }

    private JsonNode me(String token) {
        return json(http("GET", "/api/v1/auth/me", token, null));
    }

    private String passwordHash(String username) {
        return jdbc.queryForObject("SELECT password_hash FROM users WHERE username = ?", String.class, username);
    }

    @Test
    @DisplayName("PKG-01 找回：NoOp 短信通道下返回 503 SMS_CHANNEL_UNAVAILABLE，且不落任何重置令牌（存在/不存在账号同一响应）")
    void forgotPasswordFailsLoudlyWhenSmsProviderMissing() {
        HttpResponse<String> existing = postJson("/api/v1/auth/password/forgot", null,
                Map.of("account", "demo"));
        HttpResponse<String> unknown = postJson("/api/v1/auth/password/forgot", null,
                Map.of("account", "no-such-account"));

        assertThat(existing.statusCode()).isEqualTo(503);
        assertThat(json(existing).path("code").asText()).isEqualTo("SMS_CHANNEL_UNAVAILABLE");
        assertThat(json(existing).path("message").asText()).contains("短信通道未开通");

        assertThat(unknown.statusCode())
                .as("账号不存在时响应与存在时完全一致，避免账号枚举")
                .isEqualTo(existing.statusCode());
        assertThat(json(unknown).path("code").asText()).isEqualTo("SMS_CHANNEL_UNAVAILABLE");

        Integer tokens = jdbc.queryForObject("SELECT COUNT(*) FROM password_reset_tokens", Integer.class);
        assertThat(tokens).as("通道不可用时不得创建令牌，避免假成功").isZero();
    }

    @Test
    @DisplayName("PKG-01 重置：无可用令牌时返回 400 中性文案；通道未开通返回 503")
    void resetPasswordRejectsWithoutConsumableToken() {
        HttpResponse<String> noToken = postJson("/api/v1/auth/password/reset", null,
                Map.of("account", "demo", "code", "123456", "newPassword", "Stownest456"));
        assertThat(noToken.statusCode()).isEqualTo(503);
        assertThat(json(noToken).path("code").asText()).isEqualTo("SMS_CHANNEL_UNAVAILABLE");

        assertThat(passwordHash("demo"))
                .as("重置失败不得改动密码哈希")
                .isEqualTo(SEED_PASSWORD_HASH);
    }

    @Test
    @DisplayName("PKG-01 改密：未登录 401；旧密码错误 400 且哈希不变")
    void changePasswordRequiresLoginAndCorrectOldPassword() {
        assertThat(postJson("/api/v1/auth/password/change", null,
                Map.of("oldPassword", "stownest123", "newPassword", "Stownest456")).statusCode())
                .isEqualTo(401);

        String token = loginAndGetToken("demo", "stownest123");
        // 注：登录成功会触发 Argon2id 惰性升级，故此处以“登录后”的哈希作为基线
        String hashAfterLogin = passwordHash("demo");
        HttpResponse<String> wrongOld = postJson("/api/v1/auth/password/change", token,
                Map.of("oldPassword", "wrong-old-pass", "newPassword", "Stownest456"));

        assertThat(wrongOld.statusCode()).isEqualTo(400);
        assertThat(json(wrongOld).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(passwordHash("demo")).isEqualTo(hashAfterLogin);
    }

    @Test
    @DisplayName("PKG-01 改密成功：Argon2id 重哈希 + 吊销该账号全部会话（含当前会话），旧密码立即失效")
    void changePasswordRotatesHashAndRevokesAllSessions() {
        String tokenA = loginAndGetToken("demo", "stownest123");
        String tokenB = loginAndGetToken("demo", "stownest123");
        assertThat(me(tokenA).path("code").asText()).isEqualTo("OK");

        HttpResponse<String> changed = postJson("/api/v1/auth/password/change", tokenA,
                Map.of("oldPassword", "stownest123", "newPassword", "Stownest456"));

        assertThat(changed.statusCode()).as("change body=%s", changed.body()).isEqualTo(200);
        assertThat(json(changed).path("data").path("sessionsRevoked").asBoolean()).isTrue();
        assertThat(passwordHash("demo")).startsWith("$argon2id$");

        assertThat(me(tokenA).path("code").asText())
                .as("当前会话在改密后同样被吊销，需用新密码重登")
                .isEqualTo("UNAUTHORIZED");
        assertThat(me(tokenB).path("code").asText())
                .as("其它设备会话也必须失效")
                .isEqualTo("UNAUTHORIZED");

        HttpResponse<String> oldLogin = postJson("/api/v1/auth/login", null,
                Map.of("username", "demo", "password", "stownest123", "deviceType", "WEB"));
        assertThat(oldLogin.statusCode()).isEqualTo(401);

        String fresh = loginAndGetToken("demo", "Stownest456");
        assertThat(me(fresh).path("data").path("username").asText()).isEqualTo("demo");
    }
}
