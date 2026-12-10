package com.stownest.api.it;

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
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * QA 独立复验（阶段三 Wave 1 · 任务 2.2 的限流分支）——真实 Redis 上的阈值证据。
 *
 * <p>开发方对这三条限流只有 Controller 单元测试（把 {@code RedisRateLimitService} mock 掉，
 * 仅证明「抛 429 会被透出」），没有一条证明「阈值真的生效、计数键真的按 userId / IP+账号落盘」。
 * 本类用真 Redis + 真 HTTP，把三个阈值临时压到 2~3 次，逐次递增直到 429。
 *
 * <p>维度与键名：
 * <ul>
 *   <li>{@code change} 按 <b>userId</b> → {@code stownest:rl:pwd:change:user:{userId}}</li>
 *   <li>{@code forgot} / {@code reset} 按 <b>IP</b> + <b>账号</b> → {@code stownest:rl:pwd:{scope}:ip:{ip}}、
 *       {@code stownest:rl:pwd:{scope}:account:{account}}</li>
 * </ul>
 */
@TestPropertySource(properties = {
        "stownest.rate-limit.login-ip-limit=50",
        "stownest.rate-limit.password-change-per-user=2",
        "stownest.rate-limit.password-forgot-per-ip=3",
        "stownest.rate-limit.password-forgot-per-account=2"
})
class PasswordEndpointRateLimitIT extends AbstractStownestIT {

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
        clearRedisKeys("stownest:rl:login:*");
        clearRedisKeys("stownest:rl:pwd:*");
    }

    private void clearRedisKeys(String pattern) {
        Set<String> keys = redis.keys(pattern);
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    @Test
    @DisplayName("改密限流按 userId 生效：阈值 2 → 第 3 次返回 429 + Retry-After，且未触达领域层")
    void changePasswordIsRateLimitedPerUserId() {
        String token = loginAsDemo();
        // 登录会触发 SHA-256 → Argon2id 惰性升级，故以「登录后」的哈希作为不变基線
        String hashAfterLogin = passwordHashOfDemo();
        assertThat(hashAfterLogin).startsWith("$argon2id$");

        for (int attempt = 1; attempt <= 2; attempt++) {
            HttpResponse<String> res = changePassword(token, "wrong-old-pass", "Stownest456");
            assertThat(res.statusCode())
                    .as("第 %d 次（窗口内）应为 400 原密码错误，实际=%s", attempt, res.body())
                    .isEqualTo(400);
        }

        HttpResponse<String> limited = changePassword(token, "wrong-old-pass", "Stownest456");
        assertThat(limited.statusCode()).as("超阈值响应=%s", limited.body()).isEqualTo(429);
        assertThat(json(limited).path("code").asText()).isEqualTo("TOO_MANY_REQUESTS");
        assertThat(limited.headers().firstValue("Retry-After")).isPresent();

        // 计数键确实按 userId 落盘，且窗口 TTL 生效
        String key = "stownest:rl:pwd:change:user:1";
        assertThat(redis.opsForValue().get(key)).as("按 userId 的计数器").isEqualTo("3");
        Long ttl = redis.getExpire(key, TimeUnit.SECONDS);
        assertThat(ttl).as("窗口 TTL 应为正数（默认 900s）").isNotNull().isGreaterThan(0L);
        assertThat(passwordHashOfDemo())
                .as("被限流的请求不得触达领域层，密码哈希必须不变")
                .isEqualTo(hashAfterLogin);
    }

    @Test
    @DisplayName("找回限流按账号生效：阈值 2 → 同一账号第 3 次返回 429")
    void forgotPasswordIsRateLimitedPerAccount() {
        for (int attempt = 1; attempt <= 2; attempt++) {
            assertThat(forgot("demo").statusCode())
                    .as("第 %d 次（窗口内）应为 503 短信通道未开通", attempt)
                    .isEqualTo(503);
        }

        HttpResponse<String> limited = forgot("demo");
        assertThat(limited.statusCode()).as("超阈值响应=%s", limited.body()).isEqualTo(429);
        assertThat(json(limited).path("code").asText()).isEqualTo("TOO_MANY_REQUESTS");
        assertThat(limited.headers().firstValue("Retry-After")).isPresent();
        assertThat(redis.opsForValue().get("stownest:rl:pwd:forgot:account:demo")).isEqualTo("3");
    }

    @Test
    @DisplayName("找回限流按 IP 生效：阈值 3 → 同一 IP 第 4 次（换账号）返回 429")
    void forgotPasswordIsRateLimitedPerIp() {
        for (int attempt = 1; attempt <= 3; attempt++) {
            assertThat(forgot("ghost-account-" + attempt).statusCode())
                    .as("第 %d 次（窗口内、不同账号）应为 503 短信通道未开通", attempt)
                    .isEqualTo(503);
        }

        HttpResponse<String> limited = forgot("ghost-account-4");
        assertThat(limited.statusCode()).as("超 IP 阈值响应=%s", limited.body()).isEqualTo(429);
        assertThat(redis.opsForValue().get("stownest:rl:pwd:forgot:ip:127.0.0.1")).isEqualTo("4");
    }

    @Test
    @DisplayName("重置限流按账号生效（与 forgot 使用独立键）：阈值 2 → 第 3 次返回 429")
    void resetPasswordIsRateLimitedPerAccount() {
        for (int attempt = 1; attempt <= 2; attempt++) {
            HttpResponse<String> res = reset("demo", "123456", "Stownest456");
            assertThat(res.statusCode())
                    .as("第 %d 次（窗口内）应为 503 短信通道未开通，实际=%s", attempt, res.body())
                    .isEqualTo(503);
        }

        HttpResponse<String> limited = reset("demo", "123456", "Stownest456");
        assertThat(limited.statusCode()).as("超阈值响应=%s", limited.body()).isEqualTo(429);
        assertThat(redis.opsForValue().get("stownest:rl:pwd:reset:account:demo")).isEqualTo("3");
        assertThat(redis.opsForValue().get("stownest:rl:pwd:forgot:account:demo"))
                .as("reset 与 forgot 的账号计数键必须互相独立")
                .isNull();
        assertThat(passwordHashOfDemo()).isEqualTo(SEED_PASSWORD_HASH);
    }

    private String loginAsDemo() {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", "demo", "password", "stownest123", "deviceType", "WEB")));
        assertThat(res.statusCode()).as("demo 登录响应=%s", res.body()).isEqualTo(200);
        return json(res).path("data").path("token").asText();
    }

    private HttpResponse<String> changePassword(String token, String oldPassword, String newPassword) {
        return http("POST", "/api/v1/auth/password/change", token,
                writeJson(Map.of("oldPassword", oldPassword, "newPassword", newPassword)));
    }

    private HttpResponse<String> forgot(String account) {
        return http("POST", "/api/v1/auth/password/forgot", null, writeJson(Map.of("account", account)));
    }

    private HttpResponse<String> reset(String account, String code, String newPassword) {
        return http("POST", "/api/v1/auth/password/reset", null,
                writeJson(Map.of("account", account, "code", code, "newPassword", newPassword)));
    }

    private String passwordHashOfDemo() {
        return jdbc.queryForObject("SELECT password_hash FROM users WHERE id = 1", String.class);
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}
