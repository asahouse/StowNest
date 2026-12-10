package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;

import java.net.http.HttpResponse;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 安全与 RBAC 集成测试：Argon2id 惰性升级、跨屋企 IDOR 403、乐观锁 409、登录限流 429。
 * 全部经由真实 HTTP + 真 PostgreSQL/Redis 容器验证，不依赖任何 Mock。
 */
class SecurityRbacArgon2AndRateLimitIT extends AbstractStownestIT {

    private static final long FOREIGN_HOUSEHOLD_ID = 9101L;

    /**
     * devdata 种子密码 stownest123 的旧哈希：stownest-salt-v1:stownest123 的 SHA-256（64 位小写 hex），
     * 与 {@code PasswordHashUtil} 的过渡分支（LEGACY_SHA256_HEX）所认的格式完全一致。
     */
    private static final String LEGACY_SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    /**
     * 每个用例前后把种子账号显式还原为「固定旧 SHA-256 哈希 + status=1」。
     *
     * <p>为什么必要：所有 IT 共享同一套单例 Testcontainers（PostgreSQL 容器跨测试类存活、Flyway 只跑一次），
     * 任何先登录 demo/mom/dad 的用例（例如 {@code HouseholdLifecycleIT}）都会触发 Argon2id 惰性升级并改写
     * users.password_hash。所以本类的惰性升级断言不能依赖「全局 devdata 种子状态」，必须自带已知起点。
     *
     * <p>为什么不弱化验证：惰性升级路径依旧由真实 HTTP 登录驱动，断言依旧要求「只有成功登录的账号被升级、
     * 未登录账号哈希一字不改」；这里只是像其它 IT 一样把数据库状态钉到确定起点（等价于用例内 seed），
     * 消除的是执行顺序耦合，不是断言强度。
     */
    @BeforeEach
    @AfterEach
    void resetLegacySeedHashes() {
        jdbc.update("UPDATE users SET password_hash = ? WHERE id IN (1, 2, 3)", LEGACY_SEED_PASSWORD_HASH);
        jdbc.update("UPDATE users SET status = 1 WHERE id IN (1, 2, 3)");
    }

    @AfterEach
    void clearRateLimitCounters() {
        Set<String> keys = redis.keys("stownest:rl:login:ip:*");
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
        Set<String> failKeys = redis.keys("stownest:rl:login:fail:*");
        if (failKeys != null && !failKeys.isEmpty()) {
            redis.delete(failKeys);
        }
    }

    private JsonNode login(String username, String password) {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", username, "password", password, "deviceType", "WEB")));
        JsonNode body = json(res);
        return body;
    }

    private String loginAndGetToken(String username) {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", username, "password", "stownest123", "deviceType", "WEB")));
        assertThat(res.statusCode()).isEqualTo(200);
        String token = json(res).path("data").path("token").asText();
        assertThat(token).isNotBlank();
        return token;
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private String passwordHash(String username) {
        return jdbc.queryForObject("SELECT password_hash FROM users WHERE username = ?", String.class, username);
    }

    @Test
    @DisplayName("Argon2id 惰性升级：SHA-256 旧哈希仅在用户成功登录后升级为 $argon2id$")
    void argon2idLazyUpgradeOnlyOnSuccessfulLogin() {
        String momBefore = passwordHash("mom");
        assertThat(momBefore)
                .as("前置自证：用例起点（已被 resetLegacySeedHashes 钉住）应为 64 位 SHA-256 旧哈希")
                .hasSize(64)
                .isEqualTo(LEGACY_SEED_PASSWORD_HASH)
                .doesNotStartWith("$argon2id$");
        assertThat(passwordHash("demo"))
                .as("前置自证：待登录账号 demo 同样处于旧哈希状态，升级只能由本次登录触发")
                .isEqualTo(LEGACY_SEED_PASSWORD_HASH);

        loginAndGetToken("demo");

        String demoAfter = passwordHash("demo");
        assertThat(demoAfter)
                .as("登录成功即触发 Argon2id 惰性升级")
                .startsWith("$argon2id$")
                .hasSizeGreaterThan(60);

        assertThat(passwordHash("mom"))
                .as("未登录用户的哈希不应被批量改写（按需惰性升级）")
                .isEqualTo(momBefore);

        loginAndGetToken("mom");
        assertThat(passwordHash("mom")).startsWith("$argon2id$");
    }

    @Test
    @DisplayName("跨屋企 IDOR：非成员读取/写入其它屋企资源返回 403 HOUSEHOLD_ACCESS_DENIED")
    void crossHouseholdIdorReturns403() {
        seedForeignHousehold();
        String token = loginAndGetToken("demo");

        // demo 属于 1001/1002，不属于 9101
        HttpResponse<String> snapshot = http("GET",
                "/api/v1/households/" + FOREIGN_HOUSEHOLD_ID + "/snapshot", token, null);
        assertThat(snapshot.statusCode()).isEqualTo(403);
        assertThat(json(snapshot).path("code").asText()).isEqualTo("HOUSEHOLD_ACCESS_DENIED");

        assertThat(http("GET", "/api/v1/households/" + FOREIGN_HOUSEHOLD_ID + "/items", token, null).statusCode())
                .isEqualTo(403);

        // 注：payload 需带齐 seasonal 等原始类型字段——Spring Boot 4 / Jackson 3 默认开启
        // FAIL_ON_NULL_FOR_PRIMITIVES，缺省的原生 boolean 会直接 400（已作为新发现缺陷记录在验收报告中）
        HttpResponse<String> foreignWrite = http("POST", "/api/v1/households/" + FOREIGN_HOUSEHOLD_ID + "/items", token,
                writeJson(Map.of("compartmentId", 910001, "name", "IDOR", "category", "日用", "seasonal", false)));
        assertThat(foreignWrite.statusCode())
                .as("越权写入响应=%s", foreignWrite.body())
                .isEqualTo(403);

        HttpResponse<String> foreignCompartment = http("POST", "/api/v1/households/1001/items", token,
                writeJson(Map.of("compartmentId", 910001, "name", "跨屋企储物格", "category", "日用", "seasonal", false)));
        assertThat(foreignCompartment.statusCode())
                .as("即使屋企 ID 合法，储物格不属于该屋企也必须拒绝，响应=%s", foreignCompartment.body())
                .isEqualTo(403);

        assertThat(http("GET", "/api/v1/households/" + FOREIGN_HOUSEHOLD_ID
                + "/media/presign-read?objectKey=confirmed/households/1001/202601/secret.jpg", token, null).statusCode())
                .isEqualTo(403);
    }

    @Test
    @DisplayName("乐观锁：并发替换 expectedVersion 不匹配返回 409 CONFLICT")
    void staleExpectedVersionReturns409() {
        String token = loginAndGetToken("demo");
        int currentVersion = jdbc.queryForObject("SELECT version FROM items WHERE id = 1", Integer.class);

        HttpResponse<String> stale = http("POST", "/api/v1/households/1001/items/1/take", token,
                writeJson(Map.of("expectedVersion", currentVersion + 99)));
        assertThat(stale.statusCode()).isEqualTo(409);
        assertThat(json(stale).path("code").asText()).isEqualTo("CONFLICT");
        assertThat(jdbc.queryForObject("SELECT version FROM items WHERE id = 1", Integer.class))
                .as("冲突时不得推进版本号")
                .isEqualTo(currentVersion);

        HttpResponse<String> fresh = http("POST", "/api/v1/households/1001/items/1/take", token,
                writeJson(Map.of("expectedVersion", currentVersion)));
        assertThat(fresh.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT version FROM items WHERE id = 1", Integer.class))
                .isEqualTo(currentVersion + 1);

        // 还原物品状态，避免影响其它 IT 断言
        http("POST", "/api/v1/households/1001/items/1/return", token,
                writeJson(Map.of("expectedVersion", currentVersion + 1)));
    }

    @Test
    @DisplayName("登录限流：同一 IP 超过 login-ip-limit 后返回 429 且带 Retry-After")
    void loginIpRateLimitReturns429() {
        clearRateLimitCounters();

        int lastStatus = 0;
        HttpResponse<String> lastResponse = null;
        for (int attempt = 1; attempt <= 4; attempt++) {
            lastResponse = http("POST", "/api/v1/auth/login", null,
                    writeJson(Map.of("username", "qa_rate_limit_probe", "password", "wrong-password", "deviceType", "WEB")));
            lastStatus = lastResponse.statusCode();
            if (attempt <= 3) {
                assertThat(lastStatus)
                        .as("第 %d 次尝试仍应在限流窗口内放行（错误密码 → 401）", attempt)
                        .isEqualTo(401);
            }
        }

        assertThat(lastStatus).isEqualTo(429);
        assertThat(lastResponse.headers().firstValue("Retry-After")).isPresent();
        assertThat(json(lastResponse).path("code").asText()).isEqualTo("TOO_MANY_REQUESTS");
    }

    private void seedForeignHousehold() {
        Integer exists = jdbc.queryForObject(
                "SELECT count(*) FROM households WHERE id = ?", Integer.class, FOREIGN_HOUSEHOLD_ID);
        if (exists != null && exists > 0) {
            return;
        }
        jdbc.update("INSERT INTO households (id, name, owner_user_id, snapshot_version) VALUES (?, ?, 3, 1)",
                FOREIGN_HOUSEHOLD_ID, "QA 越权验证屋企");
        jdbc.update("INSERT INTO rooms (id, household_id, code, name) VALUES (91001, ?, 'qa', 'QA 房')",
                FOREIGN_HOUSEHOLD_ID);
        jdbc.update("""
                INSERT INTO furnitures (id, household_id, room_id, name, short_name, template_type, pos_json, size_json)
                VALUES (91001, ?, 91001, 'QA 柜', 'QA柜', 'drawer_unit', '[0,0,0]'::jsonb, '[1,1,1]'::jsonb)
                """, FOREIGN_HOUSEHOLD_ID);
        jdbc.update("""
                INSERT INTO compartments (id, household_id, furniture_id, name, kind,
                                          local_offset_json, size_json, slide_dir_json)
                VALUES (910001, ?, 91001, 'QA 格', 'drawer', '[0,0,0]'::jsonb, '[1,1,1]'::jsonb, '[0,0,0]'::jsonb)
                """, FOREIGN_HOUSEHOLD_ID);
    }
}
