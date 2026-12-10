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
 * {@code CreateItemRequest.iconKey / quantity} 契约回归（真实 HTTP + 真 PostgreSQL 容器，P0-1 OBS-1/OBS-2）。
 *
 * <p>产品定义要求：识别结果（icon / 数量 / bbox）必须落到物品上。本类守住「落库 + 回读一致」：
 *
 * <ul>
 *   <li>{@code iconKey} 命中既有图标白名单 → 原样落库，并在 {@code POST /items} 响应与 {@code GET /items}
 *       回读中一致；</li>
 *   <li>{@code quantity} 正整数 → 原样落库并回读一致；</li>
 *   <li>旧客户端（不传这两个字段）→ 与历史行为**完全一致**：{@code icon = expireAt ? 'sparkles' : 'package'}、
 *       {@code quantity = 1}（零回归）；</li>
 *   <li>非法 {@code iconKey}（未收录键 / 大小写不符 / 空白 / 超长 / 非字符串）→ 回退既有派生规则，
 *       <b>200 而不是 500</b>，且不写坏 {@code items.icon}（{@code VARCHAR(32)}）；</li>
 *   <li>{@code quantity} 越界（0 / 负数 / 1000）或非整数 → 既有错误码 {@code BAD_REQUEST}(400)，且不落库。</li>
 * </ul>
 */
class ItemCreateIconQuantityContractIT extends AbstractStownestIT {

    private static final long HOUSEHOLD_ID = 1001L;
    private static final long COMPARTMENT_ID = 10003L;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    // 登录限流计数器落在跨测试类共享的 Redis 容器里：本类登录 1 次/例，前后都清空，
    // 避免污染同容器上运行的 SecurityRbacArgon2AndRateLimitIT（limit=3）。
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
    @DisplayName("候选 icon/quantity 落库：POST 响应与 GET /items 回读一致")
    void iconAndQuantityArePersistedAndReadBackConsistently() {
        String token = login();
        String name = "IT 扫描落库物品 " + System.nanoTime();
        Map<String, Object> payload = basePayload(name);
        payload.put("expireDays", 28);
        payload.put("iconKey", "pill");
        payload.put("quantity", 3);

        HttpResponse<String> res = createItem(token, payload);
        assertThat(res.statusCode()).as("落库响应=%s", res.body()).isEqualTo(200);
        JsonNode item = json(res).path("data").path("item");
        long itemId = Long.parseLong(item.path("id").asText());
        assertThat(item.path("icon").asText()).as("POST 响应回显 icon").isEqualTo("pill");
        assertThat(item.path("quantity").asInt()).as("POST 响应回显 quantity").isEqualTo(3);

        // 直接查库：落库真值（不是只信响应回显）
        assertThat(iconOf(itemId)).as("items.icon 落库值").isEqualTo("pill");
        assertThat(quantityOf(itemId)).as("items.quantity 落库值").isEqualTo(3);

        // GET /items 回读一致（清单页/快照走的就是这个读路径）
        JsonNode listed = findInList(token, itemId);
        assertThat(listed).as("GET /items 应能查到 itemId=%s", itemId).isNotNull();
        assertThat(listed.path("icon").asText()).as("GET /items 回读 icon").isEqualTo("pill");
        assertThat(listed.path("quantity").asInt()).as("GET /items 回读 quantity").isEqualTo(3);
    }

    @Test
    @DisplayName("旧客户端（不传 iconKey/quantity）→ 派生 icon + quantity=1，行为零回归")
    void omittedFieldsKeepHistoricalDerivation() {
        String token = login();

        HttpResponse<String> noExpiry = createItem(token, basePayload("IT 旧客户端无期限 " + System.nanoTime()));
        assertThat(noExpiry.statusCode()).as("无期限响应=%s", noExpiry.body()).isEqualTo(200);
        JsonNode noExpiryItem = json(noExpiry).path("data").path("item");
        assertThat(noExpiryItem.path("icon").asText()).as("缺省 iconKey 且无 expireAt → package").isEqualTo("package");
        assertThat(noExpiryItem.path("quantity").asInt()).as("缺省 quantity → 1").isEqualTo(1);

        Map<String, Object> withExpiry = basePayload("IT 旧客户端有期限 " + System.nanoTime());
        withExpiry.put("expireDays", 28);
        HttpResponse<String> expiry = createItem(token, withExpiry);
        assertThat(expiry.statusCode()).as("有期限响应=%s", expiry.body()).isEqualTo(200);
        JsonNode expiryItem = json(expiry).path("data").path("item");
        assertThat(expiryItem.path("icon").asText()).as("缺省 iconKey 且有 expireAt → sparkles").isEqualTo("sparkles");
        assertThat(expiryItem.path("quantity").asInt()).isEqualTo(1);
    }

    @Test
    @DisplayName("非法 iconKey（未收录/大小写/空白/超长/非字符串）→ 200 回退派生，不 500")
    void invalidIconKeyFallsBackInsteadOfFailing() {
        String token = login();

        Object[] illegalIcons = {
                "not-a-real-icon",
                "PILL",
                "",
                "   ",
                "p".repeat(200),
                123,
                true
        };
        for (Object illegal : illegalIcons) {
            Map<String, Object> payload = basePayload("IT 非法 icon " + System.nanoTime());
            payload.put("expireDays", 28);
            payload.put("iconKey", illegal);
            HttpResponse<String> res = createItem(token, payload);
            assertThat(res.statusCode())
                    .as("iconKey=%s 应回退派生而不是 500，响应=%s", illegal, res.body())
                    .isEqualTo(200);
            JsonNode item = json(res).path("data").path("item");
            assertThat(item.path("icon").asText())
                    .as("iconKey=%s 应回退既有派生 sparkles（该物品有 expireAt）", illegal)
                    .isEqualTo("sparkles");
            long itemId = Long.parseLong(item.path("id").asText());
            assertThat(iconOf(itemId)).as("落库值也必须回退").isEqualTo("sparkles");
        }
    }

    @Test
    @DisplayName("quantity 越界（0/负数/1000）与非整数 → 400 BAD_REQUEST，且不落库")
    void invalidQuantityIsRejectedWithBadRequestAndNoSideEffect() {
        String token = login();
        long before = itemCountOfHousehold();

        for (Object illegal : new Object[]{0, -1, 1000, 99999}) {
            Map<String, Object> payload = basePayload("IT 非法数量 " + System.nanoTime());
            payload.put("quantity", illegal);
            HttpResponse<String> res = createItem(token, payload);
            assertThat(res.statusCode())
                    .as("quantity=%s 应 400，响应=%s", illegal, res.body())
                    .isEqualTo(400);
            assertThat(json(res).path("code").asText()).as("错误码沿用既有 BAD_REQUEST").isEqualTo("BAD_REQUEST");
        }

        Map<String, Object> nonNumeric = basePayload("IT 非数值数量 " + System.nanoTime());
        nonNumeric.put("quantity", "abc");
        HttpResponse<String> nonNumericRes = createItem(token, nonNumeric);
        assertThat(nonNumericRes.statusCode()).as("quantity=\"abc\" 响应=%s", nonNumericRes.body()).isEqualTo(400);
        assertThat(json(nonNumericRes).path("code").asText()).isEqualTo("BAD_REQUEST");

        assertThat(itemCountOfHousehold()).as("400 之后 items 行数不应变化").isEqualTo(before);
    }

    @Test
    @DisplayName("quantity 边界值 1 / 999 → 200 且回读一致")
    void quantityBoundariesAreAccepted() {
        String token = login();

        for (int qty : new int[]{1, 999}) {
            Map<String, Object> payload = basePayload("IT 数量边界 " + qty + " " + System.nanoTime());
            payload.put("quantity", qty);
            payload.put("iconKey", "cup-soda");
            HttpResponse<String> res = createItem(token, payload);
            assertThat(res.statusCode()).as("quantity=%d 响应=%s", qty, res.body()).isEqualTo(200);
            long itemId = Long.parseLong(json(res).path("data").path("item").path("id").asText());
            assertThat(quantityOf(itemId)).isEqualTo(qty);
            assertThat(iconOf(itemId)).isEqualTo("cup-soda");
        }
    }

    private Map<String, Object> basePayload(String name) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("compartmentId", COMPARTMENT_ID);
        payload.put("name", name);
        payload.put("category", "日用");
        payload.put("expireDays", null);
        return payload;
    }

    private HttpResponse<String> createItem(String token, Map<String, Object> payload) {
        return http("POST", "/api/v1/households/" + HOUSEHOLD_ID + "/items", token, writeJson(payload));
    }

    private JsonNode findInList(String token, long itemId) {
        HttpResponse<String> res = http("GET", "/api/v1/households/" + HOUSEHOLD_ID + "/items", token, null);
        assertThat(res.statusCode()).as("GET /items 响应=%s", res.body()).isEqualTo(200);
        for (JsonNode node : json(res).path("data")) {
            if (itemId == Long.parseLong(node.path("id").asText())) {
                return node;
            }
        }
        return null;
    }

    private long itemCountOfHousehold() {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE household_id = ?", Long.class, HOUSEHOLD_ID);
        assertThat(count).as("count(*) 不应为 null").isNotNull();
        return count;
    }

    private String iconOf(long itemId) {
        return jdbc.queryForObject(
                "SELECT icon FROM items WHERE id = ? AND household_id = ?", String.class, itemId, HOUSEHOLD_ID);
    }

    private int quantityOf(long itemId) {
        Integer quantity = jdbc.queryForObject(
                "SELECT quantity FROM items WHERE id = ? AND household_id = ?", Integer.class, itemId, HOUSEHOLD_ID);
        assertThat(quantity).as("items.quantity 非空约束").isNotNull();
        return quantity;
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
