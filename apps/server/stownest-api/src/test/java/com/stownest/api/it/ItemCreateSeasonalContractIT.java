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
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * {@code CreateItemRequest.seasonal} 契约回归（走真实 HTTP + 真 PostgreSQL 容器，覆盖 Jackson 反序列化与落库）：
 *
 * <ul>
 *   <li>字段缺失 / 显式 {@code null} → 落库 {@code false}（缺省即 false，不需要 primitive boolean）；</li>
 *   <li>显式 {@code true} → 落库 {@code true}（正向用例，防止「一律 false」的伪修复）；</li>
 *   <li>{@code "true"}/{@code ""}/{@code 1} 等 JSON 标量强制转换形态 → 400，不再被静默接受；</li>
 *   <li>显式 {@code false} → 落库 {@code false}（正向回归），字符串 {@code "false"} → 400，
 *       且 400 时不落库（行数不变）。</li>
 * </ul>
 */
class ItemCreateSeasonalContractIT extends AbstractStownestIT {

    private static final long HOUSEHOLD_ID = 1001L;
    private static final long COMPARTMENT_ID = 10003L;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    // 登录限流计数器落在跨测试类共享的 Redis 容器里：本类登录 1 次/例，
    // 前后都清空，避免污染同容器上运行的 SecurityRbacArgon2AndRateLimitIT（limit=3）。
    @BeforeEach
    void clearLoginRateLimitCountersBefore() {
        clearLoginRateLimitCounters();
    }

    @AfterEach
    void clearLoginRateLimitCountersAfter() {
        clearLoginRateLimitCounters();
    }

    private void clearLoginRateLimitCounters() {
        clearKeys("stownest:rl:login:ip:*");
        clearKeys("stownest:rl:login:fail:*");
    }

    private void clearKeys(String pattern) {
        Set<String> keys = redis.keys(pattern);
        if (keys != null && !keys.isEmpty()) {
            redis.delete(keys);
        }
    }

    @Test
    @DisplayName("请求体不传 seasonal（或显式 null）→ 落库 false；显式 true → 落库 true")
    void seasonalDefaultsToFalseWhenAbsentAndHonorsExplicitTrue() {
        String token = login();

        HttpResponse<String> omitted = createItem(token, bodyWithoutSeasonal());
        assertThat(omitted.statusCode()).as("缺省 seasonal 响应=%s", omitted.body()).isEqualTo(200);
        JsonNode omittedItem = json(omitted).path("data").path("item");
        long omittedId = Long.parseLong(omittedItem.path("id").asText());
        assertThat(omittedItem.path("seasonal").asBoolean())
                .as("响应回显的 seasonal")
                .isFalse();
        assertThat(seasonalOf(omittedId)).as("缺省 seasonal 应落库 false").isFalse();

        HttpResponse<String> explicitNull = http("POST", itemsPath(), token,
                "{\"compartmentId\":" + COMPARTMENT_ID
                        + ",\"name\":\"IT 换季契约物品 显式 null\",\"category\":\"日用\",\"seasonal\":null}");
        assertThat(explicitNull.statusCode()).as("显式 null 响应=%s", explicitNull.body()).isEqualTo(200);
        long nullId = Long.parseLong(json(explicitNull).path("data").path("item").path("id").asText());
        assertThat(seasonalOf(nullId)).as("显式 null 应等价缺省，落库 false").isFalse();

        HttpResponse<String> explicitTrue = createItem(token, bodyWithSeasonal(Boolean.TRUE));
        assertThat(explicitTrue.statusCode()).as("显式 true 响应=%s", explicitTrue.body()).isEqualTo(200);
        long trueId = Long.parseLong(json(explicitTrue).path("data").path("item").path("id").asText());
        assertThat(seasonalOf(trueId)).as("显式 true 应落库 true").isTrue();
    }

    @Test
    @DisplayName("显式 seasonal=false → 200 且落库 f（显式 false 正向回归）")
    void seasonalExplicitFalseIsPersistedAsFalse() {
        String token = login();

        HttpResponse<String> explicitFalse = createItem(token, bodyWithSeasonal(Boolean.FALSE));
        assertThat(explicitFalse.statusCode())
                .as("显式 false 响应=%s", explicitFalse.body())
                .isEqualTo(200);
        JsonNode item = json(explicitFalse).path("data").path("item");
        long falseId = Long.parseLong(item.path("id").asText());
        assertThat(item.path("seasonal").asBoolean()).as("响应回显的 seasonal").isFalse();
        assertThat(seasonalOf(falseId)).as("显式 false 应落库 false").isFalse();
    }

    @Test
    @DisplayName("seasonal 传字符串 \"false\" → 400（字符串形态一律拒绝，不做宽松转换）")
    void seasonalRejectsStringFalse() {
        String token = login();

        HttpResponse<String> res = createItem(token, bodyWithSeasonal("false"));
        assertThat(res.statusCode())
                .as("seasonal=\"false\" 应被拒绝，响应=%s", res.body())
                .isEqualTo(400);
        assertThat(json(res).path("code").asText()).isEqualTo("BAD_REQUEST");
    }

    @Test
    @DisplayName("seasonal 被拒绝返回 400 时不落库（items 行数不变）")
    void seasonalRejectionHasNoSideEffect() {
        String token = login();
        long before = itemCountOfHousehold();

        for (Object illegal : new Object[]{"false", "true", ""}) {
            HttpResponse<String> res = createItem(token, bodyWithSeasonal(illegal));
            assertThat(res.statusCode())
                    .as("seasonal=%s 应被拒绝，响应=%s", illegal, res.body())
                    .isEqualTo(400);
        }

        assertThat(itemCountOfHousehold()).as("400 之后 items 行数不应变化").isEqualTo(before);
    }

    @Test
    @DisplayName("seasonal 传字符串/空串/数字 → 400（不再静默强制转换）")
    void seasonalRejectsNonBooleanJsonScalars() {
        String token = login();

        for (Object illegal : new Object[]{"true", "", "yes", 1, 0}) {
            HttpResponse<String> res = createItem(token, bodyWithSeasonal(illegal));
            assertThat(res.statusCode())
                    .as("seasonal=%s 应被拒绝，响应=%s", illegal, res.body())
                    .isEqualTo(400);
            assertThat(json(res).path("code").asText()).isEqualTo("BAD_REQUEST");
        }
    }

    /** 请求体整体缺少 seasonal 字段。 */
    private Map<String, Object> bodyWithoutSeasonal() {
        return basePayload();
    }

    /** 请求体显式带上 seasonal（{@code null} 即 JSON null）。 */
    private Map<String, Object> bodyWithSeasonal(Object seasonal) {
        Map<String, Object> payload = basePayload();
        payload.put("seasonal", seasonal);
        return payload;
    }

    private Map<String, Object> basePayload() {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("compartmentId", COMPARTMENT_ID);
        payload.put("name", "IT 换季契约物品 " + System.nanoTime());
        payload.put("category", "日用");
        payload.put("expireDays", null);
        return payload;
    }

    private HttpResponse<String> createItem(String token, Map<String, Object> payload) {
        return http("POST", itemsPath(), token, writeJson(payload));
    }

    private String itemsPath() {
        return "/api/v1/households/" + HOUSEHOLD_ID + "/items";
    }

    private long itemCountOfHousehold() {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE household_id = ?", Long.class, HOUSEHOLD_ID);
        assertThat(count).as("count(*) 不应为 null").isNotNull();
        return count;
    }

    private boolean seasonalOf(long itemId) {
        Boolean seasonal = jdbc.queryForObject(
                "SELECT seasonal FROM items WHERE id = ? AND household_id = ?", Boolean.class, itemId, HOUSEHOLD_ID);
        assertThat(seasonal).as("items.seasonal 非空约束").isNotNull();
        return seasonal;
    }

    private String login() {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", "demo", "password", "stownest123", "deviceType", "WEB")));
        assertThat(res.statusCode()).as("demo 登录响应=%s", res.body()).isEqualTo(200);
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
}
