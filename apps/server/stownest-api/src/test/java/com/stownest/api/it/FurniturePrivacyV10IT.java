package com.stownest.api.it;

import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.util.PgVectorUtils;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * PKG-06 / REQ-16 单柜级隐私可见性与白名单共享全链路集成测试（真 PG17 + pgvector + Flyway V10 + Redis 7 + HTTP/SSE）。
 */
class FurniturePrivacyV10IT extends AbstractStownestIT {

    private static final String PASSWORD = "Stownest123";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private Flyway flyway;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private ItemMapper itemMapper;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final HttpClient streamingClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @BeforeEach
    @AfterEach
    void clearRateLimits() {
        for (String pattern : List.of(
                "stownest:rl:login:ip:*",
                "stownest:rl:login:fail:*",
                "stownest:rl:invite:join:user:*"
        )) {
            Set<String> keys = redis.keys(pattern);
            if (keys != null && !keys.isEmpty()) {
                redis.delete(keys);
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    private record UserSession(long userId, long defaultHouseholdId, String token, String nickname) {
    }

    private record PrivacyFixture(
            long householdId,
            long roomId,
            UserSession owner,
            UserSession admin,
            UserSession creator,
            UserSession sharedMember,
            UserSession unsharedMember,
            UserSession sharedViewer,
            UserSession unsharedViewer,
            UserSession outsider,
            long publicFurnitureId,
            long publicCompId,
            long restrictedFurnitureId,
            long restrictedCompId,
            long restrictedFurnitureTwoId,
            long restrictedCompTwoId
    ) {
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private UserSession registerUser(String tag) {
        String username = "pv10_" + tag + "_" + Long.toString(System.nanoTime(), 36);
        HttpResponse<String> res = http("POST", "/api/v1/auth/register", null, writeJson(Map.of(
                "username", username,
                "password", PASSWORD,
                "nickname", "P10-" + tag,
                "deviceType", "WEB"
        )));
        assertThat(res.statusCode()).as("register %s=%s", username, res.body()).isEqualTo(200);
        JsonNode data = json(res).path("data");
        return new UserSession(
                data.path("userId").asLong(),
                data.path("defaultHouseholdId").asLong(),
                data.path("token").asText(),
                "P10-" + tag
        );
    }

    private void inviteAndJoin(UserSession inviter, long householdId, UserSession joiner, String role) {
        HttpResponse<String> inviteRes = http("POST", "/api/v1/households/" + householdId + "/invites",
                inviter.token(), writeJson(Map.of("defaultRole", role)));
        assertThat(inviteRes.statusCode()).as("createInvite %s=%s", role, inviteRes.body()).isEqualTo(200);
        String code = json(inviteRes).path("data").path("inviteCode").asText();
        HttpResponse<String> joinRes = http("POST", "/api/v1/households/join",
                joiner.token(), writeJson(Map.of("inviteCode", code)));
        assertThat(joinRes.statusCode()).as("join %s=%s", role, joinRes.body()).isEqualTo(200);
    }

    private long createRoom(UserSession actor, long householdId, String name) {
        HttpResponse<String> res = http("POST", "/api/v1/households/" + householdId + "/rooms",
                actor.token(), writeJson(Map.of("name", name, "widthM", 5.0, "depthM", 4.5)));
        assertThat(res.statusCode()).isEqualTo(200);
        return json(res).path("data").path("id").asLong();
    }

    private long createFurniture(UserSession actor, long householdId, long roomId, String name, String shortName) {
        HttpResponse<String> res = http("POST",
                "/api/v1/households/" + householdId + "/rooms/" + roomId + "/furnitures",
                actor.token(), writeJson(Map.of(
                        "name", name,
                        "shortName", shortName,
                        "templateType", "drawer_unit",
                        "pos", List.of(0.0, 0.65, -1.5),
                        "size", List.of(1.4, 1.3, 0.72)
                )));
        assertThat(res.statusCode()).as("createFurniture=%s", res.body()).isEqualTo(200);
        return json(res).path("data").path("id").asLong();
    }

    private long firstCompartmentId(long furnitureId) {
        Long id = jdbc.queryForObject(
                "SELECT id FROM compartments WHERE furniture_id = ? ORDER BY id ASC LIMIT 1",
                Long.class, furnitureId);
        assertThat(id).isNotNull();
        return id;
    }

    private long createItem(UserSession actor, long householdId, long compartmentId, String name, boolean seasonal, Integer expireDays) {
        Map<String, Object> body = new java.util.LinkedHashMap<>();
        body.put("compartmentId", compartmentId);
        body.put("name", name);
        body.put("category", "日用");
        body.put("seasonal", seasonal);
        if (expireDays != null) {
            body.put("expireDays", expireDays);
        }
        HttpResponse<String> res = http("POST", "/api/v1/households/" + householdId + "/items",
                actor.token(), writeJson(body));
        assertThat(res.statusCode()).as("createItem %s=%s", name, res.body()).isEqualTo(200);
        return json(res).path("data").path("item").path("id").asLong();
    }

    private HttpResponse<String> setShares(
            UserSession actor, long householdId, long furnitureId, String visibility, List<Long> memberIds) {
        return http("PUT",
                "/api/v1/households/" + householdId + "/furnitures/" + furnitureId + "/shares",
                actor.token(), writeJson(Map.of(
                        "visibility", visibility,
                        "sharedMemberIds", memberIds
                )));
    }

    private PrivacyFixture setupFixture(String prefix) {
        UserSession owner = registerUser(prefix + "_own");
        UserSession admin = registerUser(prefix + "_adm");
        UserSession creator = registerUser(prefix + "_cre");
        UserSession sharedMember = registerUser(prefix + "_smem");
        UserSession unsharedMember = registerUser(prefix + "_umem");
        UserSession sharedViewer = registerUser(prefix + "_sviw");
        UserSession unsharedViewer = registerUser(prefix + "_uviw");
        UserSession outsider = registerUser(prefix + "_out");

        long hh = owner.defaultHouseholdId();
        inviteAndJoin(owner, hh, admin, "ADMIN");
        inviteAndJoin(owner, hh, creator, "ADMIN");
        inviteAndJoin(owner, hh, sharedMember, "MEMBER");
        inviteAndJoin(owner, hh, unsharedMember, "MEMBER");
        inviteAndJoin(owner, hh, sharedViewer, "VIEWER");
        inviteAndJoin(owner, hh, unsharedViewer, "VIEWER");

        long roomId = createRoom(owner, hh, "主卧测试房");
        long publicFurId = createFurniture(owner, hh, roomId, "客厅公开边柜", "公开边柜");
        long restrictedFurId = createFurniture(creator, hh, roomId, "隐秘主卧保险箱", "秘密保险箱");
        long restrictedFurTwoId = createFurniture(owner, hh, roomId, "第二受限隐私柜", "隐私柜二");

        assertThat(setShares(creator, hh, restrictedFurId, "RESTRICTED",
                List.of(sharedMember.userId(), sharedViewer.userId())).statusCode()).isEqualTo(200);
        assertThat(setShares(owner, hh, restrictedFurTwoId, "RESTRICTED",
                List.of(sharedMember.userId())).statusCode()).isEqualTo(200);

        return new PrivacyFixture(
                hh,
                roomId,
                owner,
                admin,
                creator,
                sharedMember,
                unsharedMember,
                sharedViewer,
                unsharedViewer,
                outsider,
                publicFurId,
                firstCompartmentId(publicFurId),
                restrictedFurId,
                firstCompartmentId(restrictedFurId),
                restrictedFurTwoId,
                firstCompartmentId(restrictedFurTwoId)
        );
    }

    private static String basisVectorLiteral(int activeIndex, float secondaryWeight) {
        float[] vec = new float[1024];
        vec[activeIndex] = 1.0f;
        if (secondaryWeight != 0.0f) {
            vec[activeIndex + 1] = secondaryWeight;
        }
        return PgVectorUtils.toPgVectorLiteral(vec);
    }

    // ------------------------------------------------------------------ 1. V10 Schema & Migration

    @Test
    @DisplayName("1. Flyway V10 幂等迁移、默认 HOUSEHOLD、created_by/furniture_id 不回填、新建家具写入 created_by")
    void v10MigrationSchemaDefaultsIdempotencyAndCreateFurnitureCreatedBy() {
        List<String> versions = jdbc.queryForList(
                "SELECT version FROM flyway_schema_history WHERE success = true ORDER BY installed_rank",
                String.class);
        assertThat(versions).contains("8", "9", "10").doesNotContain("11");

        // 幂等二次 migrate
        MigrateResult rerun = flyway.migrate();
        assertThat(rerun.success).isTrue();
        assertThat(rerun.migrationsExecuted).isZero();

        // furnitures 列与约束
        assertThat(jdbc.queryForObject(
                "SELECT is_nullable FROM information_schema.columns "
                        + "WHERE table_name = 'furnitures' AND column_name = 'visibility'",
                String.class)).isEqualTo("NO");
        assertThat(jdbc.queryForObject(
                "SELECT column_default FROM information_schema.columns "
                        + "WHERE table_name = 'furnitures' AND column_name = 'visibility'",
                String.class)).contains("HOUSEHOLD");
        assertThat(jdbc.queryForObject(
                "SELECT is_nullable FROM information_schema.columns "
                        + "WHERE table_name = 'furnitures' AND column_name = 'created_by'",
                String.class)).isEqualTo("YES");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM pg_constraint WHERE conrelid = 'furnitures'::regclass "
                        + "AND conname = 'chk_furnitures_visibility' AND contype = 'c'",
                Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForList(
                "SELECT indexname FROM pg_indexes WHERE tablename = 'furnitures'", String.class))
                .contains("idx_furnitures_hh_visibility");

        // CHECK 约束拒非法值
        assertThatThrownBy(() -> jdbc.update(
                "UPDATE furnitures SET visibility = 'PRIVATE' WHERE id = 1001"))
                .isInstanceOf(DataAccessException.class);

        // V2 种子历史行：visibility=HOUSEHOLD, created_by IS NULL, activity_logs.furniture_id IS NULL（绝不回填）
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furnitures WHERE household_id = 1001 AND visibility = 'HOUSEHOLD' AND created_by IS NULL",
                Integer.class)).isEqualTo(10);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs WHERE id IN (1, 2, 3, 4) AND furniture_id IS NOT NULL",
                Integer.class)).isZero();

        // furniture_shared_members 表与索引
        assertThat(jdbc.queryForList(
                "SELECT indexname FROM pg_indexes WHERE tablename = 'furniture_shared_members'", String.class))
                .contains("idx_fsm_hh_user");
        assertThat(jdbc.queryForList(
                "SELECT indexname FROM pg_indexes WHERE tablename = 'activity_logs'", String.class))
                .contains("idx_logs_hh_fur_created");

        // 新建家具须写入 created_by = caller userId
        UserSession owner = registerUser("v10_fur_creator");
        long roomId = createRoom(owner, owner.defaultHouseholdId(), "书房");
        long furId = createFurniture(owner, owner.defaultHouseholdId(), roomId, "新书柜", "书柜");
        assertThat(jdbc.queryForObject("SELECT visibility FROM furnitures WHERE id = ?", String.class, furId))
                .isEqualTo("HOUSEHOLD");
        assertThat(jdbc.queryForObject("SELECT created_by FROM furnitures WHERE id = ?", Long.class, furId))
                .isEqualTo(owner.userId());
    }

    // ------------------------------------------------------------------ 2. Role Matrix + Snapshot/List/GetItem

    @Test
    @DisplayName("2. 四级角色矩阵覆盖 GET /snapshot（含 35 条受限动态不挤出共享动态）、GET /items 全过滤、GET /items/{id} 403/404")
    void roleMatrixAcrossSnapshotListAndGetItemIncludingActivityLogPushdown() {
        PrivacyFixture f = setupFixture("m2");

        long publicItemId = createItem(f.owner(), f.householdId(), f.publicCompId(), "客厅公共纸巾", true, 10);
        long restrictedItemId = createItem(f.creator(), f.householdId(), f.restrictedCompId(), "受限机密文件", true, 10);
        assertThat(http("POST", "/api/v1/households/" + f.householdId() + "/items/" + restrictedItemId + "/take",
                f.sharedMember().token(), writeJson(Map.of("expectedVersion", 1))).statusCode()).isEqualTo(200);

        // 在公开动态之后插入 35 条关联受限柜的高频操作动态，验证 activity_logs 谓词下推到 LIMIT 30 之前
        for (int i = 0; i < 35; i++) {
            jdbc.update("""
                    INSERT INTO activity_logs (household_id, household_ref_id, furniture_id, actor_user_id, actor_name, action_type, summary, location_label, created_at)
                    VALUES (?, ?, ?, ?, '创建者', 'UPDATE', ?, '主卧测试房 · 秘密保险箱', NOW() + (? * INTERVAL '1 second'))
                    """, f.householdId(), f.householdId(), f.restrictedFurnitureId(), f.creator().userId(),
                    "高频受限动态-" + i, i + 10);
        }

        // 1) 有权访问受限柜的角色：OWNER, ADMIN, creator, sharedMember, sharedViewer
        for (UserSession viewer : List.of(
                f.owner(), f.admin(), f.creator(), f.sharedMember(), f.sharedViewer())) {
            HttpResponse<String> snapRes = http("GET",
                    "/api/v1/households/" + f.householdId() + "/snapshot", viewer.token(), null);
            assertThat(snapRes.statusCode()).isEqualTo(200);
            JsonNode snap = json(snapRes).path("data");
            List<String> furIds = new ArrayList<>();
            for (JsonNode room : snap.path("rooms")) {
                for (JsonNode fur : room.path("furnitures")) {
                    furIds.add(fur.path("id").asText());
                    if (String.valueOf(f.restrictedFurnitureId()).equals(fur.path("id").asText())) {
                        assertThat(fur.path("visibility").asText()).isEqualTo("RESTRICTED");
                        List<Long> sharedIds = new ArrayList<>();
                        fur.path("sharedMemberIds").forEach(n -> sharedIds.add(n.asLong()));
                        assertThat(sharedIds).containsExactlyInAnyOrder(
                                f.sharedMember().userId(), f.sharedViewer().userId());
                    }
                }
            }
            assertThat(furIds).contains(
                    String.valueOf(f.publicFurnitureId()),
                    String.valueOf(f.restrictedFurnitureId())
            );
            List<String> itemIds = new ArrayList<>();
            snap.path("items").forEach(it -> itemIds.add(it.path("id").asText()));
            assertThat(itemIds).contains(String.valueOf(publicItemId), String.valueOf(restrictedItemId));

            // GET /items 四类 filter 均包含受限物品
            for (String filter : List.of("all", "expiry", "seasonal", "taken")) {
                HttpResponse<String> listRes = http("GET",
                        "/api/v1/households/" + f.householdId() + "/items?filter=" + filter,
                        viewer.token(), null);
                assertThat(listRes.statusCode()).isEqualTo(200);
                List<String> ids = new ArrayList<>();
                json(listRes).path("data").forEach(it -> ids.add(it.path("id").asText()));
                assertThat(ids).contains(String.valueOf(restrictedItemId));
            }

            // GET /items/{restrictedItemId} -> 200
            HttpResponse<String> getRes = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/" + restrictedItemId,
                    viewer.token(), null);
            assertThat(getRes.statusCode()).isEqualTo(200);
            assertThat(json(getRes).path("data").path("name").asText()).isEqualTo("受限机密文件");
        }

        // 2) 无权访问受限柜的同屋企角色：unsharedMember, unsharedViewer
        for (UserSession viewer : List.of(f.unsharedMember(), f.unsharedViewer())) {
            HttpResponse<String> snapRes = http("GET",
                    "/api/v1/households/" + f.householdId() + "/snapshot", viewer.token(), null);
            assertThat(snapRes.statusCode()).isEqualTo(200);
            JsonNode snap = json(snapRes).path("data");

            List<String> furIds = new ArrayList<>();
            List<String> compIds = new ArrayList<>();
            for (JsonNode room : snap.path("rooms")) {
                for (JsonNode fur : room.path("furnitures")) {
                    furIds.add(fur.path("id").asText());
                    fur.path("compartments").forEach(c -> compIds.add(c.path("id").asText()));
                }
            }
            assertThat(furIds).containsExactly(String.valueOf(f.publicFurnitureId()));
            assertThat(compIds).doesNotContain(String.valueOf(f.restrictedCompId()));
            List<String> itemIds = new ArrayList<>();
            snap.path("items").forEach(it -> itemIds.add(it.path("id").asText()));
            assertThat(itemIds).containsExactly(String.valueOf(publicItemId));

            // 活动流不含任何受限柜动态，且 35 条受限动态未把公开动态挤出 LIMIT 30
            List<String> summaries = new ArrayList<>();
            snap.path("logs").forEach(l -> summaries.add(l.path("action").asText()));
            assertThat(summaries).noneMatch(s -> s.contains("高频受限动态") || s.contains("受限机密文件"));
            assertThat(summaries).anyMatch(s -> s.contains("客厅公共纸巾"));

            // GET /items 四类 filter 均不含受限物品
            for (String filter : List.of("all", "expiry", "seasonal", "taken")) {
                HttpResponse<String> listRes = http("GET",
                        "/api/v1/households/" + f.householdId() + "/items?filter=" + filter,
                        viewer.token(), null);
                assertThat(listRes.statusCode()).isEqualTo(200);
                List<String> ids = new ArrayList<>();
                json(listRes).path("data").forEach(it -> ids.add(it.path("id").asText()));
                assertThat(ids).doesNotContain(String.valueOf(restrictedItemId));
            }

            // GET /items/{restrictedItemId} -> 403 FORBIDDEN（绝非 404/200）
            HttpResponse<String> getForbidden = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/" + restrictedItemId,
                    viewer.token(), null);
            assertThat(getForbidden.statusCode()).isEqualTo(403);
            assertThat(json(getForbidden).path("code").asText()).isEqualTo("FORBIDDEN");
        }

        // 3) 不存在或跨屋企 itemId -> 404 RESOURCE_NOT_FOUND
        long outsiderItemId = createItem(
                f.outsider(), f.outsider().defaultHouseholdId(),
                firstCompartmentId(createFurniture(
                        f.outsider(), f.outsider().defaultHouseholdId(),
                        createRoom(f.outsider(), f.outsider().defaultHouseholdId(), "外屋"),
                        "外屋柜", "外柜")),
                "外屋物品", false, null);
        for (long targetItemId : List.of(999_999_999L, outsiderItemId)) {
            HttpResponse<String> notFound = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/" + targetItemId,
                    f.owner().token(), null);
            assertThat(notFound.statusCode()).isEqualTo(404);
            assertThat(json(notFound).path("code").asText()).isEqualTo("RESOURCE_NOT_FOUND");
        }
    }

    // ------------------------------------------------------------------ 3. hybridSearch 3-point predicates

    @Test
    @DisplayName("3. hybridSearch 三处谓词各自防漏（kw_hits/vec_hits LIMIT 30 前不挤占、外层 JOIN 防漏、4 参 fail-closed）")
    void hybridSearchEnforcesAllThreePredicatePositionsAndFourArgFailClosed() {
        PrivacyFixture f = setupFixture("m3");

        // A. kw_hits 防挤占（35 条受限精确命中 vs 1 条共享非精确但包含同关键词的长名物品）
        String kwToken = "防挤占绝密口令";
        String vecTarget = basisVectorLiteral(10, 0.0f);       // 与受限向量项精确匹配（distance=0）
        String vecPublicComplementary = basisVectorLiteral(10, 0.45f); // 次优向量匹配（distance>0）
        String vecRestrictedOnly = basisVectorLiteral(40, 0.0f);

        for (int i = 0; i < 35; i++) {
            jdbc.update("""
                    INSERT INTO items (household_id, compartment_id, name, category, updated_by, embedding, embedding_model_version)
                    VALUES (?, ?, ?, '隐私', ?, CAST(? AS vector), 'mock-embedding-v1-1024')
                    """, f.householdId(), f.restrictedCompId(), kwToken, f.creator().userId(), vecTarget);
        }
        jdbc.update("""
                INSERT INTO items (household_id, compartment_id, name, category, updated_by, embedding, embedding_model_version)
                VALUES (?, ?, ?, '隐私', ?, CAST(? AS vector), 'mock-embedding-v1-1024')
                """, f.householdId(), f.restrictedCompId(), "仅受限独有暗语物",
                f.creator().userId(), vecRestrictedOnly);

        // 1) HTTP GET /items/search：仅存在受限柜物品时，无权者对受限独有词返回 200 + []（关键词+向量双路 0 命中）
        String encodedExclusive = URLEncoder.encode("仅受限独有暗语物", StandardCharsets.UTF_8);
        for (UserSession unauthorized : List.of(f.unsharedMember(), f.unsharedViewer())) {
            HttpResponse<String> emptySearch = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/search?q=" + encodedExclusive,
                    unauthorized.token(), null);
            assertThat(emptySearch.statusCode()).isEqualTo(200);
            assertThat(json(emptySearch).path("data")).isEmpty();
        }
        for (UserSession authorized : List.of(f.owner(), f.admin(), f.creator(), f.sharedMember(), f.sharedViewer())) {
            HttpResponse<String> authSearch = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/search?q=" + encodedExclusive,
                    authorized.token(), null);
            assertThat(authSearch.statusCode()).isEqualTo(200);
            assertThat(json(authSearch).path("data")).isNotEmpty();
            assertThat(json(authSearch).path("data").get(0).path("name").asText()).isEqualTo("仅受限独有暗语物");
        }

        // 加入公开柜补充项，校验 kw_hits 与 vec_hits 均在 LIMIT 30 前过滤，不会被 35 条受限命中挤出 Top-K
        jdbc.update("""
                INSERT INTO items (household_id, compartment_id, name, category, updated_by, embedding, embedding_model_version)
                VALUES (?, ?, ?, '日用', ?, CAST(? AS vector), 'mock-embedding-v1-1024')
                """, f.householdId(), f.publicCompId(), "客厅公共" + kwToken + "长后缀补充条",
                f.owner().userId(), vecPublicComplementary);

        String encodedKw = URLEncoder.encode(kwToken, StandardCharsets.UTF_8);
        for (UserSession unauthorized : List.of(f.unsharedMember(), f.unsharedViewer())) {
            HttpResponse<String> kwSearch = http("GET",
                    "/api/v1/households/" + f.householdId() + "/items/search?q=" + encodedKw,
                    unauthorized.token(), null);
            assertThat(kwSearch.statusCode()).isEqualTo(200);
            JsonNode hits = json(kwSearch).path("data");
            assertThat(hits).hasSize(1);
            assertThat(hits.get(0).path("name").asText()).contains("客厅公共");
        }

        // 2) 直接测 ItemMapper.hybridSearch：注入位置① kw_hits（vectorLiteral=null）& 注入位置② vec_hits（query 不匹配）
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        tx.executeWithoutResult(status -> {
            itemMapper.enableHnswIterativeScan();

            // ① kw_hits only: 35 restricted exact matches must NOT evict public complementary item for unsharedMember
            List<ItemMapper.HybridSearchRow> kwUnshared = itemMapper.hybridSearch(
                    f.householdId(), kwToken, null, 20, f.unsharedMember().userId());
            assertThat(kwUnshared).hasSize(1);
            assertThat(kwUnshared.getFirst().getName()).contains("客厅公共");

            // ② vec_hits only (keyword misses everything): 35 distance=0 restricted vectors must NOT evict distance>0 public item
            List<ItemMapper.HybridSearchRow> vecUnshared = itemMapper.hybridSearch(
                    f.householdId(), "完全不匹配关键词ZZZ", vecTarget, 20, f.unsharedMember().userId());
            assertThat(vecUnshared).hasSize(1);
            assertThat(vecUnshared.getFirst().getName()).contains("客厅公共");

            // vec_hits targeting restricted-only vector -> 0 restricted hits for unshared, top hit for sharedViewer
            List<ItemMapper.HybridSearchRow> vecRestrictedUnshared = itemMapper.hybridSearch(
                    f.householdId(), "完全不匹配关键词ZZZ", vecRestrictedOnly, 20, f.unsharedViewer().userId());
            assertThat(vecRestrictedUnshared).extracting(ItemMapper.HybridSearchRow::getName)
                    .doesNotContain("仅受限独有暗语物", kwToken);
            List<ItemMapper.HybridSearchRow> vecRestrictedShared = itemMapper.hybridSearch(
                    f.householdId(), "完全不匹配关键词ZZZ", vecRestrictedOnly, 20, f.sharedViewer().userId());
            assertThat(vecRestrictedShared).isNotEmpty();
            assertThat(vecRestrictedShared.getFirst().getName()).isEqualTo("仅受限独有暗语物");

            // 4 参兼容委托：viewerUserId=null 强制 fail-closed（绝不返回受限物品，仍返回公开物品）
            assertThat(itemMapper.hybridSearch(f.householdId(), "仅受限独有暗语物", vecRestrictedOnly, 10))
                    .extracting(ItemMapper.HybridSearchRow::getName)
                    .doesNotContain("仅受限独有暗语物", kwToken);
            List<ItemMapper.HybridSearchRow> compatPublic = itemMapper.hybridSearch(
                    f.householdId(), kwToken, vecTarget, 10);
            assertThat(compatPublic).hasSize(1);
            assertThat(compatPublic.getFirst().getName()).contains("客厅公共");
        });

        // 3) 直接验证外层 JOIN visible_furnitures（注入位置③）即使在 RRF 已含受限 itemId 时也不泄漏家具/房间名
        Long restrictedOnlyItemId = jdbc.queryForObject(
                "SELECT id FROM items WHERE household_id = ? AND name = '仅受限独有暗语物'",
                Long.class, f.householdId());
        List<Map<String, Object>> outerRows = jdbc.queryForList("""
                WITH visible_furnitures AS (
                    SELECT f.id
                    FROM furnitures f
                    WHERE f.household_id = ?
                      AND EXISTS (
                          SELECT 1 FROM household_members hm
                          WHERE hm.household_id = f.household_id AND hm.user_id = ?
                            AND (f.visibility = 'HOUSEHOLD' OR hm.role IN ('OWNER','ADMIN')
                                 OR f.created_by = ?
                                 OR EXISTS (SELECT 1 FROM furniture_shared_members fsm
                                            WHERE fsm.household_id = f.household_id
                                              AND fsm.furniture_id = f.id AND fsm.user_id = ?))
                      )
                )
                SELECT i.id, r.name AS roomName, f.short_name AS furnitureName
                FROM (SELECT ?::bigint AS item_id) rrf
                INNER JOIN items i ON i.id = rrf.item_id AND i.household_id = ?
                INNER JOIN compartments c ON c.id = i.compartment_id AND c.household_id = ?
                INNER JOIN furnitures f ON f.id = c.furniture_id AND f.household_id = ?
                INNER JOIN visible_furnitures vf ON vf.id = f.id
                INNER JOIN rooms r ON r.id = f.room_id AND r.household_id = ?
                """,
                f.householdId(), f.unsharedMember().userId(), f.unsharedMember().userId(),
                f.unsharedMember().userId(), restrictedOnlyItemId,
                f.householdId(), f.householdId(), f.householdId(), f.householdId());
        assertThat(outerRows).isEmpty();
    }

    // ------------------------------------------------------------------ 4. Write, AI Scan, Media

    @Test
    @DisplayName("4. 写操作、跨格移动双侧校验、批量入库部分失败、AI 识物扣配额前拦截与私有媒体 403 闭合")
    void writeEndpointsAiScanAndMediaPresignReadEnforceVisibilityAndZeroLeakage() {
        PrivacyFixture f = setupFixture("m4");

        long publicItemId = createItem(f.owner(), f.householdId(), f.publicCompId(), "公开待移物", false, null);
        long restrictedItemId = createItem(f.creator(), f.householdId(), f.restrictedCompId(), "受限待护物", false, null);

        // 绑定私有媒体对象到受限物品
        String secretMediaKey = "confirmed/households/" + f.householdId() + "/202612/restricted-secret.jpg";
        jdbc.update("""
                INSERT INTO media_assets (object_key, household_id, ref_item_id, status, created_at, confirmed_at)
                VALUES (?, ?, ?, 'ACTIVE', NOW(), NOW())
                """, secretMediaKey, f.householdId(), restrictedItemId);

        UserSession badMember = f.unsharedMember();
        String base = "/api/v1/households/" + f.householdId();

        // create into restricted -> 403 FORBIDDEN
        HttpResponse<String> createRes = http("POST", base + "/items", badMember.token(),
                writeJson(Map.of("compartmentId", f.restrictedCompId(), "name", "越权入库", "seasonal", false)));
        assertThat(createRes.statusCode()).isEqualTo(403);
        assertThat(json(createRes).path("code").asText()).isEqualTo("FORBIDDEN");

        // update / photo / delete / take / return on restricted item -> 403 FORBIDDEN
        assertThat(http("PUT", base + "/items/" + restrictedItemId, badMember.token(),
                writeJson(Map.of("name", "改名"))).statusCode()).isEqualTo(403);
        assertThat(http("PUT", base + "/items/" + restrictedItemId + "/photo", badMember.token(),
                writeJson(Map.of("photoObjectKey", "tmp/households/" + f.householdId() + "/a.jpg"))).statusCode())
                .isEqualTo(403);
        assertThat(http("DELETE", base + "/items/" + restrictedItemId, badMember.token(), null).statusCode())
                .isEqualTo(403);
        assertThat(http("POST", base + "/items/" + restrictedItemId + "/take", badMember.token(), null).statusCode())
                .isEqualTo(403);

        // move: public -> restricted (target unauthorized) & restricted -> public (source unauthorized) -> 403 FORBIDDEN
        assertThat(http("POST", base + "/items/" + publicItemId + "/move", badMember.token(),
                writeJson(Map.of("targetCompartmentId", f.restrictedCompId(), "expectedVersion", 1))).statusCode())
                .isEqualTo(403);
        assertThat(http("POST", base + "/items/" + restrictedItemId + "/move", badMember.token(),
                writeJson(Map.of("targetCompartmentId", f.publicCompId(), "expectedVersion", 1))).statusCode())
                .isEqualTo(403);

        // batch: 1 public succeeds, 1 restricted fails with FORBIDDEN
        HttpResponse<String> batchRes = http("POST", base + "/items/batch", badMember.token(), writeJson(Map.of(
                "rows", List.of(
                        Map.of("compartmentId", f.publicCompId(), "name", "批量公开物品"),
                        Map.of("compartmentId", f.restrictedCompId(), "name", "批量受限物品")
                ))));
        assertThat(batchRes.statusCode()).isEqualTo(200);
        JsonNode batchData = json(batchRes).path("data");
        assertThat(batchData.path("succeeded").asInt()).isEqualTo(1);
        assertThat(batchData.path("failed").asInt()).isEqualTo(1);
        assertThat(batchData.path("rows").get(0).path("success").asBoolean()).isTrue();
        assertThat(batchData.path("rows").get(1).path("success").asBoolean()).isFalse();
        assertThat(batchData.path("rows").get(1).path("errorCode").asText()).isEqualTo("FORBIDDEN");

        // AI photo-scan on restricted compartment -> 403 FORBIDDEN without consuming daily quota
        int quotaBefore = json(http("GET", base + "/ai/quota", badMember.token(), null))
                .path("data").path("dailyUsed").asInt();
        HttpResponse<String> scanRes = http("POST", base + "/ai/photo-scan", badMember.token(),
                writeJson(Map.of("compartmentId", f.restrictedCompId())));
        assertThat(scanRes.statusCode()).isEqualTo(403);
        assertThat(json(scanRes).path("code").asText()).isEqualTo("FORBIDDEN");
        int quotaAfter = json(http("GET", base + "/ai/quota", badMember.token(), null))
                .path("data").path("dailyUsed").asInt();
        assertThat(quotaAfter).as("无权访问受限格不得消耗屋企 AI 配额").isEqualTo(quotaBefore);

        // Media presign-read -> 403 FORBIDDEN for unauthorized, 200 for authorized sharedViewer
        String encKey = URLEncoder.encode(secretMediaKey, StandardCharsets.UTF_8);
        HttpResponse<String> mediaDenied = http("GET", base + "/media/presign-read?objectKey=" + encKey,
                badMember.token(), null);
        assertThat(mediaDenied.statusCode()).isEqualTo(403);
        assertThat(json(mediaDenied).path("code").asText()).isEqualTo("FORBIDDEN");
        assertThat(http("GET", base + "/media/presign-read?objectKey=" + encKey,
                f.sharedViewer().token(), null).statusCode()).isEqualTo(200);

        // Authorized sharedMember moves restricted item between two restricted cabinets -> source name redacted in log
        HttpResponse<String> moveRestricted = http("POST", base + "/items/" + restrictedItemId + "/move",
                f.sharedMember().token(), writeJson(Map.of("targetCompartmentId", f.restrictedCompTwoId())));
        assertThat(moveRestricted.statusCode()).isEqualTo(200);
        String moveLogSummary = jdbc.queryForObject(
                "SELECT summary FROM activity_logs WHERE household_id = ? AND action_type = 'MOVE' ORDER BY id DESC LIMIT 1",
                String.class, f.householdId());
        assertThat(moveLogSummary).contains("其他位置").doesNotContain("秘密保险箱");
    }

    // ------------------------------------------------------------------ 5. Shares API + Exit Cleanup

    @Test
    @DisplayName("5. GET/PUT /shares 权限（含降级创建者）、400/403/404/409 及移除/退出后白名单清理防重入继承")
    void sharesManagementEndpointsAndMemberExitCleanup() {
        PrivacyFixture f = setupFixture("m5");
        String base = "/api/v1/households/" + f.householdId();
        String sharesPath = base + "/furnitures/" + f.restrictedFurnitureId() + "/shares";

        // 1) 非创建者 MEMBER / VIEWER -> 403 FORBIDDEN
        assertThat(http("GET", sharesPath, f.unsharedMember().token(), null).statusCode()).isEqualTo(403);
        assertThat(http("GET", sharesPath, f.sharedViewer().token(), null).statusCode()).isEqualTo(403);
        assertThat(http("PUT", sharesPath, f.sharedMember().token(),
                writeJson(Map.of("visibility", "HOUSEHOLD", "sharedMemberIds", List.of()))).statusCode())
                .isEqualTo(403);

        // 2) 创建者即使被降级为 MEMBER，仍可 GET/PUT 自己创建的家具的共享设置
        assertThat(http("PATCH", base + "/members/" + f.creator().userId() + "/role",
                f.owner().token(), writeJson(Map.of("role", "MEMBER"))).statusCode()).isEqualTo(200);
        HttpResponse<String> creatorGet = http("GET", sharesPath, f.creator().token(), null);
        assertThat(creatorGet.statusCode()).isEqualTo(200);
        assertThat(json(creatorGet).path("data").path("visibility").asText()).isEqualTo("RESTRICTED");
        int currentVersion = json(creatorGet).path("data").path("snapshotVersion").asInt();

        // 3) 不存在或跨屋企 furnitureId -> 404 RESOURCE_NOT_FOUND
        long outsiderFur = createFurniture(
                f.outsider(), f.outsider().defaultHouseholdId(),
                createRoom(f.outsider(), f.outsider().defaultHouseholdId(), "外屋"),
                "外柜", "外柜");
        assertThat(http("GET", base + "/furnitures/9999999/shares", f.owner().token(), null).statusCode())
                .isEqualTo(404);
        assertThat(http("GET", base + "/furnitures/" + outsiderFur + "/shares", f.owner().token(), null).statusCode())
                .isEqualTo(404);

        // 4) 非法 visibility / 非本屋企成员 -> 400 BAD_REQUEST
        assertThat(http("PUT", sharesPath, f.owner().token(),
                writeJson(Map.of("visibility", "PRIVATE", "sharedMemberIds", List.of()))).statusCode())
                .isEqualTo(400);
        assertThat(http("PUT", sharesPath, f.owner().token(),
                writeJson(Map.of("visibility", "RESTRICTED", "sharedMemberIds", List.of(f.outsider().userId()))))
                .statusCode()).isEqualTo(400);

        // 5) 乐观锁版本冲突 -> 409 CONFLICT
        assertThat(http("PUT", sharesPath, f.owner().token(), writeJson(Map.of(
                "visibility", "RESTRICTED",
                "sharedMemberIds", List.of(f.unsharedMember().userId()),
                "expectedSnapshotVersion", currentVersion + 99))).statusCode()).isEqualTo(409);

        // 6) 正常更新共享名单并递增 snapshotVersion
        HttpResponse<String> validPut = http("PUT", sharesPath, f.creator().token(), writeJson(Map.of(
                "visibility", "RESTRICTED",
                "sharedMemberIds", List.of(f.sharedMember().userId(), f.sharedViewer().userId()),
                "expectedSnapshotVersion", currentVersion)));
        assertThat(validPut.statusCode()).isEqualTo(200);
        assertThat(json(validPut).path("data").path("snapshotVersion").asInt()).isEqualTo(currentVersion + 1);

        // 7) removeMember 与 leaveHousehold 清理白名单，重新加入后不得继承旧共享权限
        assertThat(http("DELETE", base + "/members/" + f.sharedMember().userId(),
                f.owner().token(), null).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furniture_shared_members WHERE household_id = ? AND user_id = ?",
                Integer.class, f.householdId(), f.sharedMember().userId())).isZero();

        assertThat(http("POST", base + "/leave", f.sharedViewer().token(), null).statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furniture_shared_members WHERE household_id = ? AND user_id = ?",
                Integer.class, f.householdId(), f.sharedViewer().userId())).isZero();

        // 重新邀请加入后仍无权看受限柜
        inviteAndJoin(f.owner(), f.householdId(), f.sharedViewer(), "VIEWER");
        HttpResponse<String> rejoinSnap = http("GET", base + "/snapshot", f.sharedViewer().token(), null);
        assertThat(rejoinSnap.statusCode()).isEqualTo(200);
        List<String> rejoinedFurIds = new ArrayList<>();
        for (JsonNode r : json(rejoinSnap).path("data").path("rooms")) {
            for (JsonNode fur : r.path("furnitures")) {
                rejoinedFurIds.add(fur.path("id").asText());
            }
        }
        assertThat(rejoinedFurIds).doesNotContain(String.valueOf(f.restrictedFurnitureId()));

        // 恢复为 HOUSEHOLD 会清空白名单
        HttpResponse<String> toHousehold = http("PUT", sharesPath, f.owner().token(),
                writeJson(Map.of("visibility", "HOUSEHOLD", "sharedMemberIds", List.of())));
        assertThat(toHousehold.statusCode()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furniture_shared_members WHERE furniture_id = ?",
                Integer.class, f.restrictedFurnitureId())).isZero();
    }

    // ------------------------------------------------------------------ 6. SSE Privacy + Cross-Household IDOR

    @Test
    @DisplayName("6. SSE 广播零泄漏受限物品/家具名，跨屋企访问全部资源 403/404")
    void sseStreamsDoNotLeakRestrictedNamesAndCrossHouseholdIdor() throws Exception {
        PrivacyFixture f = setupFixture("m6");
        String base = "/api/v1/households/" + f.householdId();

        BlockingQueue<String> authorizedFrames = openSseReader(f.householdId(), f.sharedMember().token());
        BlockingQueue<String> unauthorizedFrames = openSseReader(f.householdId(), f.unsharedViewer().token());

        assertThat(nextFrameContaining(authorizedFrames, "connected", 15_000)).isTrue();
        assertThat(nextFrameContaining(unauthorizedFrames, "connected", 15_000)).isTrue();

        // 1) 在受限柜入库绝密物品：仅授权者收到含物品名的 item-changed
        createItem(f.creator(), f.householdId(), f.restrictedCompId(), "绝密保险箱金条", false, null);
        assertThat(nextFrameContaining(authorizedFrames, "绝密保险箱金条", 15_000))
                .as("授权订阅者应收到受限物品事件").isTrue();

        // 2) 更新共享设置：推中性 space-changed，绝不含受限家具名
        assertThat(setShares(f.creator(), f.householdId(), f.restrictedFurnitureId(), "RESTRICTED",
                List.of(f.sharedMember().userId(), f.sharedViewer().userId())).statusCode()).isEqualTo(200);

        // 3) 因果栅栏：在公开柜入库「公开客厅纸巾」，未授权者收到该帧前绝不允许出现任何受限名称
        createItem(f.owner(), f.householdId(), f.publicCompId(), "公开客厅纸巾", false, null);
        List<String> unauthorizedUntilFence = collectFramesUntil(unauthorizedFrames, "公开客厅纸巾", 15_000);
        assertThat(unauthorizedUntilFence)
                .as("未授权者应收到公开物品 SSE 因果栅栏帧")
                .anyMatch(line -> line.contains("公开客厅纸巾"));
        assertThat(unauthorizedUntilFence)
                .as("未授权者的 SSE 流绝不可出现受限物品或家具名")
                .noneMatch(line -> line.contains("绝密保险箱金条") || line.contains("隐秘主卧保险箱"));

        // 4) 跨屋企 IDOR 回归（outsider 无任何权限）
        assertThat(http("GET", base + "/snapshot", f.outsider().token(), null).statusCode()).isEqualTo(403);
        assertThat(http("GET", base + "/items", f.outsider().token(), null).statusCode()).isEqualTo(403);
        assertThat(http("GET", base + "/items/search?q=a", f.outsider().token(), null).statusCode()).isEqualTo(403);
        assertThat(http("GET", base + "/furnitures/" + f.restrictedFurnitureId() + "/shares",
                f.outsider().token(), null).statusCode()).isEqualTo(403);
    }

    private BlockingQueue<String> openSseReader(long householdId, String token) throws Exception {
        BlockingQueue<String> frames = new LinkedBlockingQueue<>();
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + "/api/v1/households/" + householdId + "/events"))
                .header("Authorization", "Bearer " + token)
                .header("Accept", "text/event-stream")
                .timeout(Duration.ofSeconds(60))
                .GET()
                .build();
        HttpResponse<InputStream> resp = streamingClient.send(req, HttpResponse.BodyHandlers.ofInputStream());
        assertThat(resp.statusCode()).isEqualTo(200);
        InputStream body = resp.body();
        Thread reader = new Thread(() -> {
            try (BufferedReader br = new BufferedReader(new InputStreamReader(body, StandardCharsets.UTF_8))) {
                String line;
                while ((line = br.readLine()) != null) {
                    frames.add(line);
                }
                frames.add("__EOF__");
            } catch (Exception ignored) {
                frames.add("__EOF__");
            }
        }, "privacy-sse-reader");
        reader.setDaemon(true);
        reader.start();
        return frames;
    }

    private boolean nextFrameContaining(BlockingQueue<String> frames, String token, long timeoutMs)
            throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < deadline) {
            String frame = frames.poll(deadline - System.nanoTime(), TimeUnit.NANOSECONDS);
            if (frame == null) {
                return false;
            }
            if (frame.contains(token)) {
                return true;
            }
        }
        return false;
    }

    private List<String> collectFramesUntil(BlockingQueue<String> frames, String fenceToken, long timeoutMs)
            throws InterruptedException {
        List<String> collected = new ArrayList<>();
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < deadline) {
            String frame = frames.poll(deadline - System.nanoTime(), TimeUnit.NANOSECONDS);
            if (frame == null) {
                break;
            }
            collected.add(frame);
            if (frame.contains(fenceToken)) {
                break;
            }
        }
        return collected;
    }
}
