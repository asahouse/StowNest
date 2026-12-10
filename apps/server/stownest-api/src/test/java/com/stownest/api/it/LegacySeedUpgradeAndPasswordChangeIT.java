package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import com.stownest.domain.util.PasswordHashUtil;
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
 * QA 独立复验（阶段三 Wave 1 · 任务 2.3）——开发方未跑的「连跑」回归：
 * 旧 SHA-256 种子账号登录 → 惰性升级为 Argon2id → **同一账号立刻改密码成功**。
 *
 * <p>该序列专门用来抓「二次哈希 / 重哈希错位」类回归：登录路径的惰性升级与改密路径的重哈希
 * 若各自持有不同的哈希口径（例如登录后把已升级哈希再哈希一遍，或改密时仍按 SHA-256 写入），
 * 单看任意一个用例都能通过，只有连跑才会暴露。
 */
@TestPropertySource(properties = {
        // 本类需要多次真实登录（升级前 + 改密后新旧密码），抬高 IP 登录阈值避免 429 干扰断言
        "stownest.rate-limit.login-ip-limit=50"
})
class LegacySeedUpgradeAndPasswordChangeIT extends AbstractStownestIT {

    /** V2 devdata 种子密码 stownest123 的 SHA-256（stownest-salt-v1:stownest123）。 */
    private static final String SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";
    private static final String SEED_PASSWORD = "stownest123";
    private static final String NEW_PASSWORD = "Stownest456";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    @BeforeEach
    @AfterEach
    void restoreLegacySeedHash() {
        jdbc.update("UPDATE users SET password_hash = ? WHERE id IN (1, 2, 3)", SEED_PASSWORD_HASH);
        jdbc.update("UPDATE users SET status = 1 WHERE id IN (1, 2, 3)");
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

    @Test
    @DisplayName("连跑回归：SHA-256 种子登录 → 自动升级 Argon2id → 同一账号立刻改密成功（无二次哈希）")
    void legacySeedLoginUpgradesToArgon2idAndImmediatePasswordChangeSucceeds() {
        // 0) 前置自证：库里确实是旧 SHA-256 种子哈希
        assertThat(passwordHashOf(1L)).isEqualTo(SEED_PASSWORD_HASH);
        assertThat(PasswordHashUtil.matches(SEED_PASSWORD, SEED_PASSWORD_HASH))
                .as("种子哈希能校验种子密码，否则 IT 前提不成立")
                .isTrue();

        // 1) 旧哈希账号登录 → 惰性升级
        HttpResponse<String> login = login("demo", SEED_PASSWORD);
        assertThat(login.statusCode()).as("种子账号登录响应=%s", login.body()).isEqualTo(200);
        String tokenA = json(login).path("data").path("token").asText();

        String hashAfterUpgrade = passwordHashOf(1L);
        assertThat(hashAfterUpgrade)
                .as("登录成功后必须由 SHA-256 惰性升级为 Argon2id")
                .startsWith("$argon2id$");
        assertThat(PasswordHashUtil.matches(SEED_PASSWORD, hashAfterUpgrade))
                .as("升级后的 Argon2id 哈希仍必须能校验原密码（未二次哈希）")
                .isTrue();

        // 2) 同一账号立刻改密码（不重登、不等待）
        HttpResponse<String> changed = postJson("/api/v1/auth/password/change", tokenA,
                Map.of("oldPassword", SEED_PASSWORD, "newPassword", NEW_PASSWORD));
        assertThat(changed.statusCode()).as("改密响应=%s", changed.body()).isEqualTo(200);
        assertThat(json(changed).path("data").path("sessionsRevoked").asBoolean()).isTrue();

        String hashAfterChange = passwordHashOf(1L);
        assertThat(hashAfterChange)
                .as("改密后仍是 Argon2id")
                .startsWith("$argon2id$");
        assertThat(hashAfterChange)
                .as("Argon2id 每用户独立随机盐：改密后哈希不得与升级后的哈希相同")
                .isNotEqualTo(hashAfterUpgrade);
        assertThat(PasswordHashUtil.matches(NEW_PASSWORD, hashAfterChange))
                .as("新密码必须能校验（未二次哈希）")
                .isTrue();
        assertThat(PasswordHashUtil.matches(SEED_PASSWORD, hashAfterChange))
                .as("旧密码必须立刻失效")
                .isFalse();

        // 3) 改密吊销全部会话；旧密码登录 401，新密码登录 200
        assertThat(me(tokenA).path("code").asText()).isEqualTo("UNAUTHORIZED");
        assertThat(login("demo", SEED_PASSWORD).statusCode()).isEqualTo(401);
        HttpResponse<String> relogin = login("demo", NEW_PASSWORD);
        assertThat(relogin.statusCode()).as("新密码登录响应=%s", relogin.body()).isEqualTo(200);
        String tokenB = json(relogin).path("data").path("token").asText();
        assertThat(me(tokenB).path("data").path("username").asText()).isEqualTo("demo");
        // 重新登录不应把已正确的 Argon2id 哈希再升级/再改写
        assertThat(passwordHashOf(1L))
                .as("已是 Argon2id 的哈希不得在登录时被改写（否则每登录一次哈希就变）")
                .isEqualTo(hashAfterChange);
    }

    private String passwordHashOf(long userId) {
        return jdbc.queryForObject("SELECT password_hash FROM users WHERE id = ?", String.class, userId);
    }

    private HttpResponse<String> login(String username, String password) {
        return postJson("/api/v1/auth/login", null,
                Map.of("username", username, "password", password, "deviceType", "WEB"));
    }

    private JsonNode me(String token) {
        return json(http("GET", "/api/v1/auth/me", token, null));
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
}
