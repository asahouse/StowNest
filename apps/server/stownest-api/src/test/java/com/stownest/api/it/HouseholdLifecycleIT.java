package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.service.HouseholdDomainService;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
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
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PKG-02 家庭邀请 / 成员 RBAC 闭环集成测试（真 PostgreSQL 17 + 真 Redis + 真 HTTP）。
 *
 * <p>覆盖 PO 定稿的四条硬约束：
 * <ul>
 *   <li>F：同一邀请码并发两人加入，行锁 + 条件自增让仅一人成功（max_uses=1 时同样只成功一次），成员表无双写；</li>
 *   <li>E：同一 Sa-Token 会话把 MEMBER 降级为 VIEWER 后，写接口立刻 403（无需重登）；</li>
 *   <li>H：leave / remove / dissolve / invite-redeem 落 activity_logs 固定枚举；</li>
 *   <li>转让屋主单事务无中间态、解散后访问 403、OWNER 不可被移除、最后一名 OWNER 退出 409。</li>
 * </ul>
 */
class HouseholdLifecycleIT extends AbstractStownestIT {

    private static final String SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";
    private static final String SEED_PASSWORD = "stownest123";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private HouseholdDomainService householdDomainService;

    @Autowired
    private Flyway flyway;

    private final HttpClient streamingClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @AfterEach
    void clearRateLimitCounters() {
        for (String pattern : List.of("stownest:rl:login:ip:*", "stownest:rl:login:fail:*",
                "stownest:rl:invite:join:user:*")) {
            Set<String> keys = redis.keys(pattern);
            if (keys != null && !keys.isEmpty()) {
                redis.delete(keys);
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    private record Session(long userId, String token) {
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private Session login(String username) {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", username, "password", SEED_PASSWORD, "deviceType", "WEB")));
        assertThat(res.statusCode()).as("登录 %s 失败: %s", username, res.body()).isEqualTo(200);
        JsonNode body = json(res).path("data");
        return new Session(body.path("userId").asLong(), body.path("token").asText());
    }

    /** 直接落库两个全新账号（复用种子密码哈希，登录仍走真实 Argon2id 惰性升级流程）。 */
    private Session createFreshUser(String username) {
        jdbc.update("INSERT INTO users (username, phone, email, nickname, avatar_bg, password_hash, status) "
                        + "VALUES (?, ?, ?, ?, ?, ?, 1) ON CONFLICT (username) DO NOTHING",
                username, "139" + Math.abs(username.hashCode() % 100000000), username + "@it.local",
                "家庭成员" + username, "#6C849C", SEED_PASSWORD_HASH);
        return login(username);
    }

    private long createHousehold(Session owner, String name) {
        HttpResponse<String> res = http("POST", "/api/v1/households", owner.token(),
                writeJson(Map.of("name", name)));
        assertThat(res.statusCode()).as("建房失败: %s", res.body()).isEqualTo(200);
        return json(res).path("data").path("householdId").asLong();
    }

    private JsonNode createInvite(Session operator, long householdId, String defaultRole) {
        HttpResponse<String> res = http("POST", "/api/v1/households/" + householdId + "/invites",
                operator.token(), writeJson(Map.of("defaultRole", defaultRole)));
        assertThat(res.statusCode()).as("生成邀请码失败: %s", res.body()).isEqualTo(200);
        return json(res).path("data");
    }

    private HttpResponse<String> join(String token, String inviteCode) {
        return http("POST", "/api/v1/households/join", token, writeJson(Map.of("inviteCode", inviteCode)));
    }

    private long joinedHouseholdId(HttpResponse<String> joinResponse) {
        assertThat(joinResponse.statusCode()).as("加入失败: %s", joinResponse.body()).isEqualTo(200);
        return json(joinResponse).path("data").path("householdId").asLong();
    }

    private void setInviteMaxUses(String inviteCode, int maxUses) {
        jdbc.update("UPDATE household_invites SET max_uses = ? WHERE invite_code = ?", maxUses, inviteCode);
    }

    /**
     * 用固定数据直接落一间房 + 家具 + 默认储物格，返回该储物格 id（写物品需要 compartmentId）。
     *
     * <p>刻意不走 POST /rooms / POST /rooms/{id}/furnitures：Testcontainers 的 datasource URL 没有
     * `stringtype=unspecified`（dev/prod 有），String 参数写 jsonb 列会被 PG 拒绝；本用例验证的是
     * 家庭生命周期，不需要绕道空间编辑接口，因此用 SQL 夹具避免引入与本任务无关的环境差异。
     */
    private long createRoomAndCompartment(Session operator, long householdId) {
        jdbc.update("INSERT INTO rooms (household_id, code, name, sort_order) VALUES (?, 'it-room', '测试房间', 0)",
                householdId);
        Long roomId = jdbc.queryForObject(
                "SELECT id FROM rooms WHERE household_id = ? ORDER BY id DESC LIMIT 1", Long.class, householdId);
        jdbc.update("INSERT INTO furnitures (household_id, room_id, name, short_name, template_type, pos_json, size_json) "
                        + "VALUES (?, ?, '测试衣柜', '衣柜', 'wardrobe_tall', '[0,0.65,-1.5]'::jsonb, '[1.4,1.3,0.72]'::jsonb)",
                householdId, roomId);
        Long furnitureId = jdbc.queryForObject(
                "SELECT id FROM furnitures WHERE room_id = ? ORDER BY id DESC LIMIT 1", Long.class, roomId);
        jdbc.update("INSERT INTO compartments (household_id, furniture_id, name, kind, "
                        + "local_offset_json, size_json, slide_dir_json, sort_order) "
                        + "VALUES (?, ?, '默认储物格', 'drawer', '[0,0,0.02]'::jsonb, '[1,0.36,0.56]'::jsonb, "
                        + "'[0,0,0.42]'::jsonb, 0)",
                householdId, furnitureId);
        return jdbc.queryForObject(
                "SELECT id FROM compartments WHERE household_id = ? ORDER BY id DESC LIMIT 1", Long.class, householdId);
    }

    private HttpResponse<String> createItem(Session actor, long householdId, long compartmentId, String name) {
        return http("POST", "/api/v1/households/" + householdId + "/items", actor.token(),
                writeJson(Map.of(
                        "compartmentId", compartmentId,
                        "name", name,
                        "category", "日用",
                        "seasonal", false
                )));
    }

    private List<String> auditActions(long householdId) {
        return jdbc.queryForList(
                "SELECT action_type FROM activity_logs WHERE household_id = ? ORDER BY id",
                String.class, householdId);
    }

    // ------------------------------------------------------------------ F：并发兑换

    @Test
    @DisplayName("F：同一邀请码 max_uses=1 时并发两人加入，仅一人成功且成员表无双写")
    void concurrentInviteRedemptionWithSingleUseAllowsExactlyOneWinner() throws Exception {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "并发兑换屋企");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        setInviteMaxUses(code, 1);

        Session first = createFreshUser("it_join_alpha");
        Session second = createFreshUser("it_join_beta");

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            CyclicBarrier barrier = new CyclicBarrier(2);
            List<Future<HttpResponse<String>>> futures = pool.invokeAll(List.of(
                    () -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        return join(first.token(), code);
                    },
                    () -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        return join(second.token(), code);
                    }
            ));
            List<Integer> statuses = List.of(
                    futures.get(0).get(30, TimeUnit.SECONDS).statusCode(),
                    futures.get(1).get(30, TimeUnit.SECONDS).statusCode()
            );

            assertThat(statuses).as("并发兑换结果=%s", statuses).containsExactlyInAnyOrder(200, 409);
        } finally {
            pool.shutdownNow();
        }

        Integer memberRows = jdbc.queryForObject(
                "SELECT COUNT(*) FROM household_members WHERE household_id = ? AND role = 'MEMBER'",
                Integer.class, householdId);
        assertThat(memberRows).as("max_uses=1 必须只有一条成员写入").isEqualTo(1);

        Integer usedCount = jdbc.queryForObject(
                "SELECT used_count FROM household_invites WHERE invite_code = ?", Integer.class, code);
        assertThat(usedCount).as("仅成功的那一次消耗邀请码次数").isEqualTo(1);

        assertThat(auditActions(householdId)).contains("invite_redeem");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs WHERE household_id = ? AND action_type = 'invite_redeem'",
                Integer.class, householdId)).isEqualTo(1);
    }

    @Test
    @DisplayName("F：max_uses=10 时同一邀请码并发两人加入均成功，且各自只写一行成员")
    void concurrentInviteRedemptionWithSpareCapacityLetsBothJoinWithoutDuplication() throws Exception {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "并发双人屋企");
        String code = createInvite(owner, householdId, "VIEWER").path("inviteCode").asText();

        Session first = createFreshUser("it_join_gamma");
        Session second = createFreshUser("it_join_delta");

        ExecutorService pool = Executors.newFixedThreadPool(2);
        List<Integer> statuses;
        try {
            CyclicBarrier barrier = new CyclicBarrier(2);
            List<Future<HttpResponse<String>>> futures = pool.invokeAll(List.of(
                    () -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        return join(first.token(), code);
                    },
                    () -> {
                        barrier.await(10, TimeUnit.SECONDS);
                        return join(second.token(), code);
                    }
            ));
            statuses = List.of(
                    futures.get(0).get(30, TimeUnit.SECONDS).statusCode(),
                    futures.get(1).get(30, TimeUnit.SECONDS).statusCode()
            );
        } finally {
            pool.shutdownNow();
        }

        assertThat(statuses).as("有余额时两人都应成功: %s", statuses).containsExactly(200, 200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM household_members WHERE household_id = ?", Integer.class, householdId))
                .isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(DISTINCT user_id) FROM household_members WHERE household_id = ?",
                Integer.class, householdId)).as("成员表不得出现同一用户重复行").isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT used_count FROM household_invites WHERE invite_code = ?", Integer.class, code))
                .isEqualTo(2);
    }

    // ------------------------------------------------------------------ E：角色即时降级

    @Test
    @DisplayName("E：同一会话 MEMBER→VIEWER 后写接口立刻 403，读接口仍 200（无需重登）")
    void roleDowngradeTakesEffectImmediatelyOnSameSession() {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "降级验证屋企");
        long compartmentId = createRoomAndCompartment(owner, householdId);

        Session mom = login("mom");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        assertThat(joinedHouseholdId(join(mom.token(), code))).isEqualTo(householdId);

        HttpResponse<String> beforeDowngrade = createItem(mom, householdId, compartmentId, "降级前的入库");
        assertThat(beforeDowngrade.statusCode())
                .as("MEMBER 降级前应可入库: %s", beforeDowngrade.body()).isEqualTo(200);

        // OWNER 通过既有角色接口把 mom 降为 VIEWER（服务端即时驱逐角色缓存）
        HttpResponse<String> patch = http("PATCH",
                "/api/v1/households/" + householdId + "/members/" + mom.userId() + "/role",
                owner.token(), writeJson(Map.of("role", "VIEWER")));
        assertThat(patch.statusCode()).as("降级失败: %s", patch.body()).isEqualTo(200);

        // 同一个 token、同一个会话，立刻写 -> 403
        HttpResponse<String> afterDowngrade = createItem(mom, householdId, compartmentId, "降级后的入库");
        assertThat(afterDowngrade.statusCode())
                .as("降级后必须立刻 403（无需重登）: %s", afterDowngrade.body())
                .isEqualTo(403);
        assertThat(json(afterDowngrade).path("code").asText()).isEqualTo("HOUSEHOLD_ACCESS_DENIED");

        // 读接口（成员列表 / 快照）对 VIEWER 仍放行
        assertThat(http("GET", "/api/v1/households/" + householdId + "/members", mom.token(), null)
                .statusCode()).isEqualTo(200);
        assertThat(http("GET", "/api/v1/households/" + householdId + "/snapshot", mom.token(), null)
                .statusCode()).isEqualTo(200);
    }

    @Test
    @DisplayName("E/SSE：降级为 VIEWER 后既有 SSE 连接仍可收事件（只读允许），被移除时服务端立刻断流")
    void sseStreamSurvivesDowngradeButIsClosedOnRemoval() throws Exception {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "SSE 成员屋企");
        long compartmentId = createRoomAndCompartment(owner, householdId);

        Session mom = login("mom");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        joinedHouseholdId(join(mom.token(), code));

        BlockingQueue<String> frames = new LinkedBlockingQueue<>();
        HttpRequest sseRequest = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + "/api/v1/households/" + householdId + "/events"))
                .header("Authorization", "Bearer " + mom.token())
                .header("Accept", "text/event-stream")
                .timeout(Duration.ofSeconds(60))
                .GET()
                .build();
        HttpResponse<InputStream> sse = streamingClient.send(sseRequest, HttpResponse.BodyHandlers.ofInputStream());
        assertThat(sse.statusCode()).isEqualTo(200);
        InputStream body = sse.body();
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
        }, "sse-reader");
        reader.setDaemon(true);
        reader.start();

        assertThat(nextFrameContaining(frames, "connected", 15_000))
                .as("SSE 握手应收到 connected 帧").isTrue();

        // 降级为 VIEWER：既有连接不断（只读角色收事件属于允许行为）
        assertThat(http("PATCH", "/api/v1/households/" + householdId + "/members/" + mom.userId() + "/role",
                owner.token(), writeJson(Map.of("role", "VIEWER"))).statusCode()).isEqualTo(200);
        assertThat(createItem(owner, householdId, compartmentId, "降级后屋主入库").statusCode()).isEqualTo(200);
        assertThat(nextFrameContaining(frames, "item-changed", 15_000))
                .as("降级后的 VIEWER 仍能收到只读事件").isTrue();

        // 移除成员：服务端必须立刻踢掉该用户的 SSE 连接，且后续写接口 403
        HttpResponse<String> removed = http("DELETE",
                "/api/v1/households/" + householdId + "/members/" + mom.userId(), owner.token(), null);
        assertThat(removed.statusCode()).as("移除成员失败: %s", removed.body()).isEqualTo(200);
        assertThat(nextFrameContaining(frames, "__EOF__", 15_000))
                .as("被移除成员的 SSE 长连接必须被服务端关闭").isTrue();
        assertThat(http("GET", "/api/v1/households/" + householdId + "/members", mom.token(), null)
                .statusCode()).isEqualTo(403);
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

    // ------------------------------------------------------------------ 转让屋主原子性

    @Test
    @DisplayName("转让屋主：失败不产生中间态；成功后 households.owner_user_id 与成员角色同事务切换")
    void transferOwnerIsAtomicAndRejectsNonMembers() {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "转让屋主屋企");

        Session dad = login("dad");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        joinedHouseholdId(join(dad.token(), code));

        // 失败路径 1：目标不是本屋企成员 -> 404，且不产生任何写入
        HttpResponse<String> toOutsider = http("POST", "/api/v1/households/" + householdId + "/transfer-owner",
                owner.token(), writeJson(Map.of("targetUserId", 987654L)));
        assertThat(toOutsider.statusCode()).as("转让给非成员应 404: %s", toOutsider.body()).isEqualTo(404);
        assertThat(ownerOf(householdId)).as("失败不得改动 owner_user_id").isEqualTo(owner.userId());
        assertThat(roleOf(householdId, owner.userId())).isEqualTo("OWNER");
        assertThat(roleOf(householdId, dad.userId())).isEqualTo("MEMBER");

        // 失败路径 2：非 OWNER 发起 -> 403
        HttpResponse<String> byMember = http("POST", "/api/v1/households/" + householdId + "/transfer-owner",
                dad.token(), writeJson(Map.of("targetUserId", dad.userId())));
        assertThat(byMember.statusCode()).as("非屋主转让应 403: %s", byMember.body()).isEqualTo(403);
        assertThat(ownerOf(householdId)).isEqualTo(owner.userId());

        // 成功路径
        HttpResponse<String> transfer = http("POST", "/api/v1/households/" + householdId + "/transfer-owner",
                owner.token(), writeJson(Map.of("targetUserId", dad.userId())));
        assertThat(transfer.statusCode()).as("转让失败: %s", transfer.body()).isEqualTo(200);

        assertThat(ownerOf(householdId)).isEqualTo(dad.userId());
        assertThat(roleOf(householdId, dad.userId())).isEqualTo("OWNER");
        assertThat(roleOf(householdId, owner.userId())).isEqualTo("ADMIN");
        assertThat(auditActions(householdId)).contains("owner_transfer");
    }

    private long ownerOf(long householdId) {
        return jdbc.queryForObject("SELECT owner_user_id FROM households WHERE id = ?", Long.class, householdId);
    }

    private String roleOf(long householdId, long userId) {
        return jdbc.queryForObject(
                "SELECT role FROM household_members WHERE household_id = ? AND user_id = ?",
                String.class, householdId, userId);
    }

    // ------------------------------------------------------------------ 移除 / 退出 / OWNER 保护

    @Test
    @DisplayName("移除成员：OWNER 不可被移除、不能移除自己、ADMIN 可移除 MEMBER 并写 member_remove 审计")
    void removeMemberGuardsOwnerAndSelfAndWritesAudit() {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "移除成员屋企");

        Session mom = login("mom");
        String adminCode = createInvite(owner, householdId, "ADMIN").path("inviteCode").asText();
        joinedHouseholdId(join(mom.token(), adminCode));

        HttpResponse<String> removeOwner = http("DELETE",
                "/api/v1/households/" + householdId + "/members/" + owner.userId(), mom.token(), null);
        assertThat(removeOwner.statusCode())
                .as("ADMIN 移除 OWNER 必须被拒: %s", removeOwner.body())
                .isEqualTo(403);
        assertThat(removeOwner.body()).contains("屋主不可被移除");

        HttpResponse<String> removeSelf = http("DELETE",
                "/api/v1/households/" + householdId + "/members/" + owner.userId(), owner.token(), null);
        assertThat(removeSelf.statusCode()).as("移除自己应 400: %s", removeSelf.body()).isEqualTo(400);

        HttpResponse<String> removed = http("DELETE",
                "/api/v1/households/" + householdId + "/members/" + mom.userId(), owner.token(), null);
        assertThat(removed.statusCode()).as("移除 MEMBER/ADMIN 应成功: %s", removed.body()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM household_members WHERE household_id = ? AND user_id = ?",
                Integer.class, householdId, mom.userId())).isZero();
        assertThat(auditActions(householdId)).contains("member_remove");
        // 被移除后角色缓存失效，同一 token 立刻失去访问权
        assertThat(http("GET", "/api/v1/households/" + householdId + "/members", mom.token(), null)
                .statusCode()).isEqualTo(403);
    }

    @Test
    @DisplayName("退出屋企：最后一名 OWNER 409「请先转让屋企或解散」，普通成员退出成功并写 member_leave 审计")
    void leaveHouseholdBlocksSoleOwnerAndAuditsOrdinaryMembers() {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "退出屋企屋企");

        Session dad = login("dad");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        joinedHouseholdId(join(dad.token(), code));

        HttpResponse<String> soleOwnerLeave = http("POST",
                "/api/v1/households/" + householdId + "/leave", owner.token(), null);
        assertThat(soleOwnerLeave.statusCode()).as("唯一屋主退出应 409: %s", soleOwnerLeave.body()).isEqualTo(409);
        assertThat(json(soleOwnerLeave).path("message").asText()).contains("请先转让屋企或解散");
        assertThat(roleOf(householdId, owner.userId())).isEqualTo("OWNER");

        HttpResponse<String> memberLeave = http("POST",
                "/api/v1/households/" + householdId + "/leave", dad.token(), null);
        assertThat(memberLeave.statusCode()).as("普通成员退出应成功: %s", memberLeave.body()).isEqualTo(200);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM household_members WHERE household_id = ? AND user_id = ?",
                Integer.class, householdId, dad.userId())).isZero();
        assertThat(auditActions(householdId)).contains("member_leave");
        assertThat(http("GET", "/api/v1/households/" + householdId + "/members", dad.token(), null)
                .statusCode()).isEqualTo(403);
    }

    // ------------------------------------------------------------------ 解散

    @Test
    @DisplayName("解散屋企：confirmName 不一致 400；一致则级联清空房间/成员且原成员访问 403")
    void dissolveRequiresExactNameAndRevokesAllAccess() {
        Session owner = login("demo");
        String name = "待解散屋企";
        long householdId = createHousehold(owner, name);
        createRoomAndCompartment(owner, householdId);

        HttpResponse<String> wrongName = http("DELETE", "/api/v1/households/" + householdId, owner.token(),
                writeJson(Map.of("confirmName", "待解散屋企2")));
        assertThat(wrongName.statusCode()).as("名称不一致应 400: %s", wrongName.body()).isEqualTo(400);
        assertThat(http("GET", "/api/v1/households/" + householdId + "/snapshot", owner.token(), null)
                .statusCode()).isEqualTo(200);

        HttpResponse<String> dissolved = http("DELETE", "/api/v1/households/" + householdId, owner.token(),
                writeJson(Map.of("confirmName", name)));
        assertThat(dissolved.statusCode()).as("解散失败: %s", dissolved.body()).isEqualTo(200);

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM households WHERE id = ?", Integer.class, householdId))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM household_members WHERE household_id = ?",
                Integer.class, householdId)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM rooms WHERE household_id = ?", Integer.class, householdId))
                .isZero();

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs WHERE household_id = ? AND action_type = 'household_dissolve'",
                Integer.class, householdId))
                .as("V7 起 household_id 由 ON DELETE SET NULL 置空，解散行不再挂当前归属")
                .isZero();

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs WHERE household_ref_id = ? AND action_type = 'household_dissolve'",
                Integer.class, householdId))
                .as("解散审计行必须保留，且可用 household_ref_id 倒查")
                .isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT household_id FROM activity_logs WHERE household_ref_id = ? AND action_type = 'household_dissolve'",
                Long.class, householdId))
                .as("解散后 household_id 应为 NULL")
                .isNull();

        HttpResponse<String> afterDissolve = http("GET",
                "/api/v1/households/" + householdId + "/snapshot", owner.token(), null);
        assertThat(afterDissolve.statusCode()).as("解散后访问 403/404: %s", afterDissolve.body())
                .isIn(403, 404);
    }

    @Test
    @DisplayName("V7 审计留痕：解散行按 household_ref_id 倒查，普通成员活动流不报错且不含解散行")
    void dissolveAuditIsRetrievableByHouseholdRefAndHiddenFromMemberFeed() {
        Session owner = login("demo");
        String name = "留痕倒查屋企";
        long householdId = createHousehold(owner, name);

        Session mom = login("mom");
        String code = createInvite(owner, householdId, "MEMBER").path("inviteCode").asText();
        assertThat(joinedHouseholdId(join(mom.token(), code))).isEqualTo(householdId);

        // 解散前：普通成员活动流正常，邀请码兑换行可读，且所有审计行 ref 已对齐原 id
        JsonNode feedBefore = json(http("GET",
                "/api/v1/households/" + householdId + "/snapshot", mom.token(), null)).path("data").path("logs");
        assertThat(feedBefore.size()).as("成员活动流应包含兑换审计").isPositive();
        List<String> feedActions = new ArrayList<>();
        for (JsonNode log : feedBefore) {
            feedActions.add(log.path("action").asText());
        }
        assertThat(feedActions)
                .anySatisfy(action -> assertThat(action).contains("通过邀请码加入了屋企"))
                .allSatisfy(action -> assertThat(action).doesNotContain("解散了屋企"));
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs WHERE household_id = ? "
                        + "AND household_ref_id IS DISTINCT FROM household_id",
                Integer.class, householdId))
                .as("写入路径必须双写 household_ref_id = household_id")
                .isZero();
        assertThat(householdDomainService.findDissolutionAudits(householdId)).isEmpty();

        HttpResponse<String> dissolved = http("DELETE", "/api/v1/households/" + householdId, owner.token(),
                writeJson(Map.of("confirmName", name)));
        assertThat(dissolved.statusCode()).as("解散失败: %s", dissolved.body()).isEqualTo(200);

        // 倒查路径：service + mapper 按 household_ref_id 取解散行（不新增 HTTP 端点，见交付报告选择）
        List<ActivityLogEntity> audits = householdDomainService.findDissolutionAudits(householdId);
        assertThat(audits).hasSize(1);
        ActivityLogEntity audit = audits.getFirst();
        assertThat(audit.getActionType()).isEqualTo(HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE);
        assertThat(audit.getHouseholdId()).as("解散后 household_id 由 ON DELETE SET NULL 置空").isNull();
        assertThat(audit.getHouseholdRefId()).isEqualTo(householdId);
        assertThat(audit.getSummary()).contains(name);
        assertThat(audit.getActorUserId()).isEqualTo(owner.userId());
        assertThat(audit.getLocationLabel()).isEqualTo("家庭管理 · 屋企设置");
        assertThat(householdDomainService.findDissolutionAudits(householdId + 999_999L)).isEmpty();

        // 解散后原成员读活动流：不报 500（403/404 是预期），且永远不会把解散行吐给普通成员
        HttpResponse<String> feedAfter = http("GET",
                "/api/v1/households/" + householdId + "/snapshot", mom.token(), null);
        assertThat(feedAfter.statusCode()).as("解散后成员读流不得 500: %s", feedAfter.body()).isIn(403, 404);
    }

    @Test
    @DisplayName("V7 迁移可重复执行：再次 migrate 不报错，且 schema 为可空 household_id + SET NULL 外键")
    void v7MigrationIsRepeatableAndSchemaMatchesRetentionContract() {
        MigrateResult second = flyway.migrate();
        assertThat(second.migrationsExecuted)
                .as("已应用的 V7 不得重复执行（IF EXISTS / IF NOT EXISTS 幂等写法）")
                .isZero();
        assertThat(second.success).isTrue();

        assertThat(jdbc.queryForObject(
                "SELECT is_nullable FROM information_schema.columns "
                        + "WHERE table_name = 'activity_logs' AND column_name = 'household_id'",
                String.class)).isEqualTo("YES");
        assertThat(jdbc.queryForObject(
                "SELECT is_nullable FROM information_schema.columns "
                        + "WHERE table_name = 'activity_logs' AND column_name = 'household_ref_id'",
                String.class)).isEqualTo("YES");

        // confdeltype='n' 即 ON DELETE SET NULL；且 household_id 上只应剩一个外键
        assertThat(jdbc.queryForObject(
                "SELECT confdeltype FROM pg_constraint WHERE conname = 'fk_activity_logs_household_id'",
                String.class)).isEqualTo("n");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM pg_constraint c JOIN pg_attribute a "
                        + "ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) "
                        + "WHERE c.conrelid = 'activity_logs'::regclass AND c.contype = 'f' "
                        + "AND a.attname = 'household_id'",
                Integer.class)).isEqualTo(1);

        String refIndex = jdbc.queryForObject(
                "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_logs_household_ref'", String.class);
        assertThat(refIndex)
                .contains("household_ref_id")
                .contains("created_at DESC");

        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM activity_logs "
                        + "WHERE household_id IS NOT NULL AND household_ref_id IS DISTINCT FROM household_id",
                Integer.class))
                .as("历史行回填后不得存在 ref 与当前归属不一致的审计行")
                .isZero();
    }

    // ------------------------------------------------------------------ 邀请码列表 / 撤销

    @Test
    @DisplayName("邀请码撤销：列表含 revoked 状态、重复撤销幂等、撤销后兑换 409、VIEWER 看不到列表")
    void inviteRevocationIsIdempotentAndRoleGuarded() {
        Session owner = login("demo");
        long householdId = createHousehold(owner, "撤销邀请码屋企");
        JsonNode invite = createInvite(owner, householdId, "MEMBER");
        String code = invite.path("inviteCode").asText();
        long inviteId = invite.path("inviteId").asLong();
        assertThat(inviteId).isPositive();

        HttpResponse<String> list = http("GET", "/api/v1/households/" + householdId + "/invites",
                owner.token(), null);
        assertThat(list.statusCode()).isEqualTo(200);
        JsonNode first = json(list).path("data").get(0);
        assertThat(first.path("inviteCode").asText()).isEqualTo(code);
        assertThat(first.path("maxUses").asInt()).isEqualTo(10);
        assertThat(first.path("usedCount").asInt()).isZero();
        assertThat(first.path("revoked").asBoolean()).isFalse();
        assertThat(first.path("createdBy").asLong()).isEqualTo(owner.userId());

        HttpResponse<String> revoked = http("POST",
                "/api/v1/households/" + householdId + "/invites/" + inviteId + "/revoke", owner.token(), null);
        assertThat(revoked.statusCode()).isEqualTo(200);
        assertThat(json(revoked).path("data").path("revoked").asBoolean()).isTrue();

        // 幂等：再撤一次仍是 200 且 revoked=true
        HttpResponse<String> revokedAgain = http("POST",
                "/api/v1/households/" + householdId + "/invites/" + inviteId + "/revoke", owner.token(), null);
        assertThat(revokedAgain.statusCode()).isEqualTo(200);
        assertThat(json(revokedAgain).path("data").path("revoked").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject(
                "SELECT revoked_at FROM household_invites WHERE id = ?", java.sql.Timestamp.class, inviteId))
                .isNotNull();

        // 撤销后兑换 -> 409
        Session dad = login("dad");
        HttpResponse<String> joinAfterRevoke = join(dad.token(), code);
        assertThat(joinAfterRevoke.statusCode()).as("撤销后兑换应 409: %s", joinAfterRevoke.body()).isEqualTo(409);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM household_members WHERE household_id = ?", Integer.class, householdId))
                .isEqualTo(1);

        // VIEWER 无权查看邀请码列表
        String viewerCode = createInvite(owner, householdId, "VIEWER").path("inviteCode").asText();
        assertThat(joinedHouseholdId(join(dad.token(), viewerCode))).isEqualTo(householdId);
        assertThat(http("GET", "/api/v1/households/" + householdId + "/invites", dad.token(), null)
                .statusCode()).isEqualTo(403);
        // 但 VIEWER 可读成员列表
        assertThat(http("GET", "/api/v1/households/" + householdId + "/members", dad.token(), null)
                .statusCode()).isEqualTo(200);
    }
}
