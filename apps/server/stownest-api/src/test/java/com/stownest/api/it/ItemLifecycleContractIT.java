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
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * P0-3 PKG-04 物品生命周期契约（真实 HTTP + 真 PostgreSQL 容器）。
 *
 * <p>逐条守住任务功能面，且每条都做「接口回读」而不是只看响应体：
 *
 * <ul>
 *   <li>编辑（名称/图标/数量/过期天数/归类）→ {@code PUT /items/{id}} 后 {@code GET /items} 回读一致，
 *       并直接查库核对 {@code items} 列值；</li>
 *   <li>跨格移动（跨家具 + 跨房间）→ {@code POST /items/{id}/move} 后目标格有它、原格不再有它；</li>
 *   <li>删除 → {@code GET /items} 与 {@code GET /items/search} 都不再命中；</li>
 *   <li>批量入库 → 部分失败逐条返回成败与原因，成功行 {@code GET /items} 可回读，且 {@code batch_id} 落库；</li>
 *   <li>搜索走真实 {@code /items/search} 接口（不是端侧过滤）。</li>
 * </ul>
 *
 * <p>数据基线来自 dev 种子：household 1001、{@code 10003}（主卧·药箱抽屉）→ 目标是
 * {@code 10007}（客厅·玄关柜），天然跨家具 + 跨房间。
 */
class ItemLifecycleContractIT extends AbstractStownestIT {

    private static final long HOUSEHOLD_ID = 1001L;
    /** 主卧 · 衣柜 A · 上层常备药格 */
    private static final long SOURCE_COMPARTMENT_ID = 10003L;
    /** 客厅 · 玄关柜 · 出门随手抽屉（跨家具 + 跨房间目标） */
    private static final long TARGET_COMPARTMENT_ID = 10007L;
    /** 另一个屋企（1002）的储物格：批量入库的「故意失败」目标 */
    private static final long FOREIGN_COMPARTMENT_ID = 20001L;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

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
    @DisplayName("编辑：名称/图标/数量/过期天数/归类 → 响应与 GET /items 回读一致")
    void editItemIsReadBackConsistently() {
        String token = login();
        long itemId = createItem(token, "IT 编辑前物品 " + System.nanoTime(), SOURCE_COMPARTMENT_ID, null, null);

        Map<String, Object> edit = new LinkedHashMap<>();
        edit.put("name", "IT 编辑后物品 " + System.nanoTime());
        edit.put("category", "药品");
        edit.put("iconKey", "heart-pulse");
        edit.put("quantity", 7);
        edit.put("expireDays", 45);
        edit.put("expectedVersion", versionOf(itemId));

        HttpResponse<String> res = http("PUT",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/" + itemId, token, writeJson(edit));
        assertThat(res.statusCode()).as("编辑响应=%s", res.body()).isEqualTo(200);
        JsonNode mutated = json(res).path("data").path("item");
        assertThat(mutated.path("name").asText()).isEqualTo(edit.get("name"));
        assertThat(mutated.path("icon").asText()).isEqualTo("heart-pulse");
        assertThat(mutated.path("quantity").asInt()).isEqualTo(7);
        assertThat(mutated.path("category").asText()).isEqualTo("药品");

        // 接口回读（清单页/快照读的就是这条路径）
        JsonNode listed = findInList(token, itemId);
        assertThat(listed).as("GET /items 应能读到 itemId=%s", itemId).isNotNull();
        assertThat(listed.path("name").asText()).isEqualTo(edit.get("name"));
        assertThat(listed.path("icon").asText()).isEqualTo("heart-pulse");
        assertThat(listed.path("quantity").asInt()).isEqualTo(7);
        assertThat(listed.path("category").asText()).isEqualTo("药品");
        assertThat(listed.path("expireAt").asText())
                .isEqualTo(java.time.LocalDate.now().plusDays(45).toString());

        // 落库真值，不只信响应
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT name, icon, quantity, category, expire_at, version FROM items WHERE id = ? AND household_id = ?",
                itemId, HOUSEHOLD_ID);
        assertThat(row.get("name")).isEqualTo(edit.get("name"));
        assertThat(row.get("icon")).isEqualTo("heart-pulse");
        assertThat(row.get("quantity")).isEqualTo(7);
        assertThat(row.get("version")).isEqualTo(2);
    }

    @Test
    @DisplayName("编辑：expectedVersion 过期 → 409 CONFLICT，且不写坏数据")
    void editWithStaleVersionConflicts() {
        String token = login();
        long itemId = createItem(token, "IT 编辑冲突 " + System.nanoTime(), SOURCE_COMPARTMENT_ID, null, null);

        Map<String, Object> stale = new LinkedHashMap<>();
        stale.put("name", "IT 不该落库的名字");
        stale.put("expectedVersion", 999);

        HttpResponse<String> res = http("PUT",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/" + itemId, token, writeJson(stale));
        assertThat(res.statusCode()).as("冲突响应=%s", res.body()).isEqualTo(409);
        assertThat(json(res).path("code").asText()).isEqualTo("CONFLICT");

        String name = jdbc.queryForObject(
                "SELECT name FROM items WHERE id = ? AND household_id = ?", String.class, itemId, HOUSEHOLD_ID);
        assertThat(name).as("409 时名称不得被改写").isNotEqualTo("IT 不该落库的名字");
    }

    @Test
    @DisplayName("跨格移动：跨家具 + 跨房间 → 目标格有它、原格不再有它（回读一致）")
    void moveItemAcrossFurnitureAndRoom() {
        String token = login();
        long itemId = createItem(token, "IT 移动物品 " + System.nanoTime(), SOURCE_COMPARTMENT_ID, null, null);
        assertThat(compartmentOf(token, itemId)).isEqualTo(String.valueOf(SOURCE_COMPARTMENT_ID));

        Map<String, Object> move = new LinkedHashMap<>();
        move.put("targetCompartmentId", TARGET_COMPARTMENT_ID);
        move.put("expectedVersion", versionOf(itemId));

        HttpResponse<String> res = http("POST",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/" + itemId + "/move", token, writeJson(move));
        assertThat(res.statusCode()).as("移动响应=%s", res.body()).isEqualTo(200);
        assertThat(json(res).path("data").path("item").path("compartmentId").asText())
                .isEqualTo(String.valueOf(TARGET_COMPARTMENT_ID));

        // 接口回读：目标格有它、原格不再有它
        assertThat(compartmentOf(token, itemId)).as("GET /items 回读 compartmentId").isEqualTo("10007");
        assertThat(itemsInCompartment(token, SOURCE_COMPARTMENT_ID))
                .as("原格 10003 不应再列出该物品")
                .doesNotContain(String.valueOf(itemId));
        assertThat(itemsInCompartment(token, TARGET_COMPARTMENT_ID))
                .as("目标格 10007 应列出该物品")
                .contains(String.valueOf(itemId));

        // 落库真值
        Long dbCompartment = jdbc.queryForObject(
                "SELECT compartment_id FROM items WHERE id = ? AND household_id = ?",
                Long.class, itemId, HOUSEHOLD_ID);
        assertThat(dbCompartment).isEqualTo(TARGET_COMPARTMENT_ID);
    }

    @Test
    @DisplayName("删除：GET /items 与 GET /items/search 都不再命中")
    void deleteRemovesFromListAndSearch() {
        String token = login();
        String uniqueName = "IT 删除目标 " + System.nanoTime();
        long itemId = createItem(token, uniqueName, SOURCE_COMPARTMENT_ID, null, null);

        assertThat(searchHits(token, uniqueName)).as("删除前搜索应命中").isNotEmpty();

        HttpResponse<String> res = http("DELETE",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/" + itemId, token, null);
        assertThat(res.statusCode()).as("删除响应=%s", res.body()).isEqualTo(200);

        assertThat(findInList(token, itemId)).as("删除后 GET /items 不再有它").isNull();
        // 搜索是关键词 + pgvector 混合排序，结果集天然不止一条（相似物品会一起返回）；
        // 所以「不再命中」的准确断言是：该物品本身不在结果里（按 id 与名称同时校验）。
        List<JsonNode> hits = searchHits(token, uniqueName);
        List<String> hitIds = hits.stream().map(h -> h.path("id").asText()).toList();
        List<String> hitNames = hits.stream().map(h -> h.path("name").asText()).toList();
        assertThat(hitIds).as("删除后搜索不应再返回该物品 id").doesNotContain(String.valueOf(itemId));
        assertThat(hitNames).as("删除后搜索不应再返回该物品名称").doesNotContain(uniqueName);
        Long remaining = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE id = ? AND household_id = ?", Long.class, itemId, HOUSEHOLD_ID);
        assertThat(remaining).isZero();
    }

    @Test
    @DisplayName("批量入库：部分失败逐条可见；成功行可回读且 batch_id 落库")
    void batchIngestReportsPerRowOutcomeAndPersistsBatchId() {
        String token = login();
        long before = itemCountOfHousehold();
        String tag = "IT 批量 " + System.nanoTime();

        List<Map<String, Object>> rows = new ArrayList<>();
        rows.add(batchRow(SOURCE_COMPARTMENT_ID, tag + " 口罩", "日用", 5));
        rows.add(batchRow(SOURCE_COMPARTMENT_ID, "   ", "日用", null));           // 故意失败：名称为空
        rows.add(batchRow(FOREIGN_COMPARTMENT_ID, tag + " 越界格", "日用", null)); // 故意失败：别的屋企的格
        rows.add(batchRow(SOURCE_COMPARTMENT_ID, tag + " 退烧贴", "药品", 28));

        HttpResponse<String> res = http("POST",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/batch", token,
                writeJson(Map.of("rows", rows)));
        assertThat(res.statusCode()).as("批量响应=%s", res.body()).isEqualTo(200);

        JsonNode data = json(res).path("data");
        String batchId = data.path("batchId").asText();
        assertThat(batchId).as("批次号").startsWith("PB-");
        assertThat(data.path("total").asInt()).isEqualTo(4);
        assertThat(data.path("succeeded").asInt()).as("两行成功").isEqualTo(2);
        assertThat(data.path("failed").asInt()).as("两行失败").isEqualTo(2);

        JsonNode rowResults = data.path("rows");
        assertThat(rowResults.size()).isEqualTo(4);
        assertThat(rowResults.get(0).path("success").asBoolean()).isTrue();
        assertThat(rowResults.get(1).path("success").asBoolean()).isFalse();
        assertThat(rowResults.get(1).path("errorMessage").asText()).contains("名称");
        assertThat(rowResults.get(2).path("success").asBoolean()).isFalse();
        assertThat(rowResults.get(2).path("errorMessage").asText()).isNotBlank();
        assertThat(rowResults.get(3).path("success").asBoolean()).isTrue();

        // 成功行：GET /items 回读 + batchId 随行返回（PO 硬口径：落库可读双证）
        String firstId = rowResults.get(0).path("itemId").asText();
        JsonNode listed = findInList(token, Long.parseLong(firstId));
        assertThat(listed).as("批量成功行应能 GET /items 回读到").isNotNull();
        assertThat(listed.path("batchId").asText()).as("GET /items 回读 batchId").isEqualTo(batchId);

        // 落库真值：同批两行共享同一个 batch_id，失败行没有落库
        List<String> storedBatchIds = jdbc.queryForList(
                "SELECT batch_id FROM items WHERE household_id = ? AND category IN ('日用','药品') AND name LIKE ?",
                String.class, HOUSEHOLD_ID, tag + "%");
        assertThat(storedBatchIds).as("成功行 batch_id 落库").hasSize(2).containsOnly(batchId);
        assertThat(itemCountOfHousehold()).as("失败行不落库（净增 2）").isEqualTo(before + 2);
    }

    @Test
    @DisplayName("搜索：真实 /items/search 接口按关键词命中（不是端侧过滤）")
    void searchEndpointMatchesByName() {
        String token = login();
        String uniqueName = "IT 搜索命中 " + System.nanoTime();
        createItem(token, uniqueName, SOURCE_COMPARTMENT_ID, null, null);

        List<JsonNode> hits = searchHits(token, uniqueName);
        assertThat(hits).as("真实搜索接口应命中刚创建的物品")
                .anySatisfy(hit -> assertThat(hit.path("name").asText()).isEqualTo(uniqueName));
    }

    // ------------------------------------------------------------------
    // helpers
    // ------------------------------------------------------------------

    private Map<String, Object> batchRow(long compartmentId, String name, String category, Integer expireDays) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("compartmentId", compartmentId);
        row.put("name", name);
        row.put("category", category);
        row.put("expireDays", expireDays);
        return row;
    }

    private long createItem(String token, String name, long compartmentId, Integer expireDays, Integer quantity) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("compartmentId", compartmentId);
        payload.put("name", name);
        payload.put("category", "日用");
        payload.put("expireDays", expireDays);
        payload.put("quantity", quantity);
        HttpResponse<String> res = http("POST",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items", token, writeJson(payload));
        assertThat(res.statusCode()).as("入库响应=%s", res.body()).isEqualTo(200);
        return Long.parseLong(json(res).path("data").path("item").path("id").asText());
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

    private String compartmentOf(String token, long itemId) {
        JsonNode node = findInList(token, itemId);
        assertThat(node).as("itemId=%s 应在清单里", itemId).isNotNull();
        return node.path("compartmentId").asText();
    }

    private List<String> itemsInCompartment(String token, long compartmentId) {
        HttpResponse<String> res = http("GET", "/api/v1/households/" + HOUSEHOLD_ID + "/items", token, null);
        assertThat(res.statusCode()).isEqualTo(200);
        List<String> ids = new ArrayList<>();
        for (JsonNode node : json(res).path("data")) {
            if (String.valueOf(compartmentId).equals(node.path("compartmentId").asText())) {
                ids.add(node.path("id").asText());
            }
        }
        return ids;
    }

    private List<JsonNode> searchHits(String token, String q) {
        HttpResponse<String> res = http("GET",
                "/api/v1/households/" + HOUSEHOLD_ID + "/items/search?q=" + java.net.URLEncoder
                        .encode(q, java.nio.charset.StandardCharsets.UTF_8),
                token, null);
        assertThat(res.statusCode()).as("搜索响应=%s", res.body()).isEqualTo(200);
        List<JsonNode> hits = new ArrayList<>();
        for (JsonNode node : json(res).path("data")) {
            hits.add(node);
        }
        return hits;
    }

    private int versionOf(long itemId) {
        Integer version = jdbc.queryForObject(
                "SELECT version FROM items WHERE id = ? AND household_id = ?", Integer.class, itemId, HOUSEHOLD_ID);
        assertThat(version).as("items.version 非空").isNotNull();
        return version;
    }

    private long itemCountOfHousehold() {
        Long count = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE household_id = ?", Long.class, HOUSEHOLD_ID);
        assertThat(count).isNotNull();
        return count;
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
