package com.stownest.api.it;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.output.MigrateResult;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import tools.jackson.databind.JsonNode;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 搭空间 Phase B-1 后端契约集成测试（真 PostgreSQL 17 + 真 Redis + 真 HTTP）。
 *
 * <p>覆盖两条本包改动面：
 * <ul>
 *   <li>Q1：注册只创建空白屋企 + OWNER 成员关系，不再预置默认主卧 / drawer_unit 起始家具 / 起始抽屉；</li>
 *   <li>Q10/Q13：迁移 V9 新增 rooms/furnitures.layout_source（可空、默认 MANUAL、CHECK 枚举约束），
 *       房间/家具写接口接受可选 layoutSource（缺省 MANUAL / 非法值 400 / 显式 ESTIMATED|SCANNED 回读一致），
 *       快照 DTO 回读一致（历史 NULL 归一为 MANUAL），吊柜 wall_cabinet 允许 y=1.75 且缺省坐标悬空 1.75。</li>
 * </ul>
 */
class SpaceBuilderPhaseB1IT extends AbstractStownestIT {

    private static final String PASSWORD = "Stownest123";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private Flyway flyway;

    // ------------------------------------------------------------------ helpers

    private record NewUser(long userId, long householdId, String token, String nickname) {
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private NewUser registerFresh(String tag) {
        String username = "b1_" + tag + "_" + Long.toString(System.nanoTime(), 36);
        String nickname = "B1-" + tag;
        HttpResponse<String> res = http("POST", "/api/v1/auth/register", null,
                writeJson(Map.of(
                        "username", username,
                        "password", PASSWORD,
                        "nickname", nickname,
                        "deviceType", "WEB"
                )));
        assertThat(res.statusCode()).as("注册 %s 响应=%s", username, res.body()).isEqualTo(200);
        JsonNode data = json(res).path("data");
        return new NewUser(
                data.path("userId").asLong(),
                data.path("defaultHouseholdId").asLong(),
                data.path("token").asText(),
                nickname
        );
    }

    private HttpResponse<String> post(String path, String token, Object body) {
        return http("POST", path, token, writeJson(body));
    }

    private HttpResponse<String> patch(String path, String token, Object body) {
        return http("PATCH", path, token, writeJson(body));
    }

    private JsonNode snapshot(NewUser user) {
        HttpResponse<String> res = http(
                "GET", "/api/v1/households/" + user.householdId() + "/snapshot", user.token(), null);
        assertThat(res.statusCode()).as("快照响应=%s", res.body()).isEqualTo(200);
        return json(res).path("data");
    }

    private JsonNode findRoom(JsonNode snapshot, long roomId) {
        for (JsonNode room : snapshot.path("rooms")) {
            if (String.valueOf(roomId).equals(room.path("id").asText())) {
                return room;
            }
        }
        throw new AssertionError("快照中找不到房间 " + roomId + "：" + snapshot.path("rooms"));
    }

    private JsonNode findFurniture(JsonNode snapshot, long furnitureId) {
        for (JsonNode room : snapshot.path("rooms")) {
            for (JsonNode furniture : room.path("furnitures")) {
                if (String.valueOf(furnitureId).equals(furniture.path("id").asText())) {
                    return furniture;
                }
            }
        }
        throw new AssertionError("快照中找不到家具 " + furnitureId + "：" + snapshot.path("rooms"));
    }

    private int roomCount(long householdId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM rooms WHERE household_id = ?", Integer.class, householdId);
        return count != null ? count : 0;
    }

    private int furnitureCount(long householdId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM furnitures WHERE household_id = ?", Integer.class, householdId);
        return count != null ? count : 0;
    }

    private int compartmentCount(long householdId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM compartments WHERE household_id = ?", Integer.class, householdId);
        return count != null ? count : 0;
    }

    private String roomLayoutSource(long roomId) {
        return jdbc.queryForObject("SELECT layout_source FROM rooms WHERE id = ?", String.class, roomId);
    }

    private String furnitureLayoutSource(long furnitureId) {
        return jdbc.queryForObject("SELECT layout_source FROM furnitures WHERE id = ?", String.class, furnitureId);
    }

    private long createRoom(NewUser user, Map<String, Object> body) {
        HttpResponse<String> res = post(
                "/api/v1/households/" + user.householdId() + "/rooms", user.token(), body);
        assertThat(res.statusCode()).as("POST /rooms 响应=%s", res.body()).isEqualTo(200);
        return json(res).path("data").path("id").asLong();
    }

    private long createFurniture(NewUser user, long roomId, Map<String, Object> body) {
        HttpResponse<String> res = post(
                "/api/v1/households/" + user.householdId() + "/rooms/" + roomId + "/furnitures",
                user.token(), body);
        assertThat(res.statusCode()).as("POST /furnitures 响应=%s", res.body()).isEqualTo(200);
        return json(res).path("data").path("id").asLong();
    }

    private Map<String, Object> drawerUnitBody() {
        return Map.of(
                "name", "衣柜 A · 基础抽屉",
                "shortName", "衣柜",
                "templateType", "drawer_unit",
                "pos", List.of(-0.3, 0.65, -1.75),
                "size", List.of(1.45, 1.3, 0.72)
        );
    }

    // ------------------------------------------------------------------ Q1

    @Test
    @DisplayName("Q1 注册：只创建空白屋企 + OWNER 成员关系（0 房间 / 0 家具 / 0 抽屉），既有演示种子不受影响")
    void registerCreatesEmptyHouseholdWithOwnerAndNoStarterLayout() {
        // 前置自证：V2 演示家庭 1001 的演示种子（主卧/家具）仍在，注册改动没有动 devdata 与已有家庭
        assertThat(roomCount(1001L)).as("V2 演示家庭 1001 应保留 3 间演示房间").isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furnitures WHERE household_id = 1001 AND template_type = 'wall_cabinet'",
                Integer.class)).isPositive();

        String username = "b1_empty_" + Long.toString(System.nanoTime(), 36);
        HttpResponse<String> register = post("/api/v1/auth/register", null, Map.of(
                "username", username,
                "password", PASSWORD,
                "nickname", "新空白家",
                "deviceType", "WEB"
        ));
        assertThat(register.statusCode()).as("注册响应=%s", register.body()).isEqualTo(200);
        JsonNode data = json(register).path("data");
        String token = data.path("token").asText();
        long userId = data.path("userId").asLong();
        long householdId = data.path("defaultHouseholdId").asLong();

        // 响应/会话口径不变：仍返回 1 个 OWNER 屋企与可用 token
        assertThat(token).isNotBlank();
        assertThat(householdId).isPositive();
        assertThat(data.path("households")).hasSize(1);
        assertThat(data.path("households").get(0).path("householdId").asLong()).isEqualTo(householdId);
        assertThat(data.path("households").get(0).path("role").asText()).isEqualTo("OWNER");

        // 真库计数：空屋企（0 rooms / 0 furnitures / 0 compartments）+ 唯一 OWNER 成员关系
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM households WHERE id = ? AND owner_user_id = ? AND name = ?",
                Integer.class, householdId, userId, "新空白家" + "的屋企")).isEqualTo(1);
        assertThat(jdbc.queryForObject(
                "SELECT role FROM household_members WHERE household_id = ? AND user_id = ?",
                String.class, householdId, userId)).isEqualTo("OWNER");
        assertThat(roomCount(householdId)).as("注册后房间数必须为 0").isZero();
        assertThat(furnitureCount(householdId)).as("注册后家具数必须为 0").isZero();
        assertThat(compartmentCount(householdId)).as("注册后抽屉/收纳格数必须为 0").isZero();

        // 快照口径：空 rooms/items，snapshotVersion 初始为 1
        JsonNode snapshot = snapshot(new NewUser(userId, householdId, token, "新空白家"));
        assertThat(snapshot.path("householdId").asLong()).isEqualTo(householdId);
        assertThat(snapshot.path("myRole").asText()).isEqualTo("OWNER");
        assertThat(snapshot.path("snapshotVersion").asInt()).isEqualTo(1);
        assertThat(snapshot.path("rooms")).isEmpty();
        assertThat(snapshot.path("items")).isEmpty();
        assertThat(snapshot.path("members")).hasSize(1);
    }

    // ------------------------------------------------------------------ Q10 迁移

    @Test
    @DisplayName("Q10 迁移 V9：rooms/furnitures 新增可空 layout_source（默认 MANUAL + CHECK 枚举约束），V10 已落地且 V11 尚未占用")
    void v9MigrationAddsNullableLayoutSourceWithManualDefaultAndEnumCheck() {
        // 迁移版本：V9 已应用（SpaceBuilder layoutSource）；V10 已落地（PKG-06 单柜隐私）；V11 留给物品别名（尚未占用）
        List<String> versions = jdbc.queryForList(
                "SELECT version FROM flyway_schema_history WHERE success = true ORDER BY installed_rank",
                String.class);
        assertThat(versions).contains("1", "8", "9", "10").doesNotContain("11");

        // 列可空 + 默认 MANUAL（两张表）
        for (String table : List.of("rooms", "furnitures")) {
            assertThat(jdbc.queryForObject(
                    "SELECT is_nullable FROM information_schema.columns "
                            + "WHERE table_name = ? AND column_name = 'layout_source'",
                    String.class, table)).as("%s.layout_source 必须可空", table).isEqualTo("YES");
            String columnDefault = jdbc.queryForObject(
                    "SELECT column_default FROM information_schema.columns "
                            + "WHERE table_name = ? AND column_name = 'layout_source'",
                    String.class, table);
            assertThat(columnDefault).as("%s.layout_source 缺省必须为 MANUAL", table).contains("MANUAL");
            assertThat(jdbc.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.columns "
                            + "WHERE table_name = ? AND column_name = 'layout_source' AND data_type = 'character varying'",
                    Integer.class, table)).isEqualTo(1);
        }

        // 既有数据（V2 演示种子）默认 MANUAL
        assertThat(jdbc.queryForObject(
                "SELECT layout_source FROM rooms WHERE id = 101", String.class)).isEqualTo("MANUAL");
        assertThat(jdbc.queryForObject(
                "SELECT layout_source FROM furnitures WHERE id = 1001", String.class)).isEqualTo("MANUAL");
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM rooms WHERE id IN (101, 102, 103) AND layout_source = 'MANUAL'",
                Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM furnitures WHERE household_id = 1001 AND layout_source = 'MANUAL'",
                Integer.class)).isEqualTo(10);

        // 用一个隔离的临时屋企验证：列默认值 → MANUAL、NULL 允许、非法枚举被 CHECK 约束拒绝
        long probeOwner = 1L;
        jdbc.update("INSERT INTO households (name, owner_user_id) VALUES ('V9 迁移探针', ?)", probeOwner);
        Long probeHouseholdId = jdbc.queryForObject(
                "SELECT id FROM households WHERE name = 'V9 迁移探针' ORDER BY id DESC LIMIT 1", Long.class);
        try {
            jdbc.update("INSERT INTO rooms (household_id, code, name, sort_order) "
                    + "VALUES (?, 'v9_probe_room', 'V9 探针房间', 0)", probeHouseholdId);
            Long probeRoomId = jdbc.queryForObject(
                    "SELECT id FROM rooms WHERE household_id = ? AND code = 'v9_probe_room'",
                    Long.class, probeHouseholdId);
            assertThat(roomLayoutSource(probeRoomId)).as("未指定 layout_source 的房间应取列默认 MANUAL")
                    .isEqualTo("MANUAL");

            // 可空：显式置 NULL 必须允许（读侧归一为 MANUAL）
            jdbc.update("UPDATE rooms SET layout_source = NULL WHERE id = ?", probeRoomId);
            assertThat(roomLayoutSource(probeRoomId)).isNull();

            // CHECK 约束：非法枚举值被数据库兜底拒绝
            assertThatThrownBy(() -> jdbc.update(
                    "UPDATE rooms SET layout_source = 'AUTO' WHERE id = ?", probeRoomId))
                    .isInstanceOf(DataAccessException.class);

            jdbc.update("INSERT INTO furnitures (household_id, room_id, name, short_name, template_type, "
                            + "pos_json, size_json, rotation_y) "
                            + "VALUES (?, ?, 'V9 探针柜', '探针柜', 'drawer_unit', '[0,0.65,-1.5]'::jsonb, "
                            + "'[1.4,1.3,0.72]'::jsonb, 0)",
                    probeHouseholdId, probeRoomId);
            Long probeFurnitureId = jdbc.queryForObject(
                    "SELECT id FROM furnitures WHERE household_id = ?", Long.class, probeHouseholdId);
            assertThat(furnitureLayoutSource(probeFurnitureId)).as("未指定 layout_source 的家具应取列默认 MANUAL")
                    .isEqualTo("MANUAL");
            assertThatThrownBy(() -> jdbc.update(
                    "UPDATE furnitures SET layout_source = 'SCAN' WHERE id = ?", probeFurnitureId))
                    .isInstanceOf(DataAccessException.class);
            assertThat(furnitureLayoutSource(probeFurnitureId)).as("被拒绝的非法枚举不得改写原值")
                    .isEqualTo("MANUAL");
        } finally {
            jdbc.update("DELETE FROM households WHERE id = ?", probeHouseholdId);
        }

        // 幂等：二次 flyway.migrate() 不再执行任何迁移
        MigrateResult second = flyway.migrate();
        assertThat(second.success).isTrue();
        assertThat(second.migrationsExecuted)
                .as("已应用的 V9 不得重复执行（ADD COLUMN IF NOT EXISTS / 约束存在性判断）")
                .isZero();
    }

    // ------------------------------------------------------------------ Q10 写接口 + 回读

    @Test
    @DisplayName("Q10 房间写接口：缺省 MANUAL、显式 ESTIMATED/SCANNED 回读一致、PATCH 未传回 MANUAL、非法枚举 400、快照 NULL 归一")
    void roomLayoutSourceWriteApisAndSnapshotReadback() {
        NewUser user = registerFresh("room");
        String roomsPath = "/api/v1/households/" + user.householdId() + "/rooms";

        // 1) POST /rooms 未传 layoutSource → 落库 MANUAL，响应与快照回读一致
        long defaultRoomId = createRoom(user, Map.of("name", "默认来源房间", "widthM", 5.0, "depthM", 4.5));
        assertThat(roomLayoutSource(defaultRoomId)).isEqualTo("MANUAL");
        assertThat(findRoom(snapshot(user), defaultRoomId).path("layoutSource").asText()).isEqualTo("MANUAL");

        // 2) POST /rooms 显式 ESTIMATED / SCANNED → 响应、直连 SQL 与快照三处一致
        HttpResponse<String> estimatedRes = post(roomsPath, user.token(),
                Map.of("name", "估算房间", "widthM", 4.2, "depthM", 3.6, "layoutSource", "ESTIMATED"));
        assertThat(estimatedRes.statusCode()).as("ESTIMATED 建房响应=%s", estimatedRes.body()).isEqualTo(200);
        assertThat(json(estimatedRes).path("data").path("layoutSource").asText()).isEqualTo("ESTIMATED");
        long estimatedRoomId = json(estimatedRes).path("data").path("id").asLong();
        assertThat(roomLayoutSource(estimatedRoomId)).isEqualTo("ESTIMATED");
        assertThat(findRoom(snapshot(user), estimatedRoomId).path("layoutSource").asText()).isEqualTo("ESTIMATED");

        long scannedRoomId = createRoom(user,
                Map.of("name", "扫描房间", "widthM", 3.4, "depthM", 3.0, "layoutSource", "SCANNED"));
        assertThat(roomLayoutSource(scannedRoomId)).isEqualTo("SCANNED");
        assertThat(findRoom(snapshot(user), scannedRoomId).path("layoutSource").asText()).isEqualTo("SCANNED");

        // 3) 非法枚举 → 400 BAD_REQUEST（统一错误信封），且不落库
        HttpResponse<String> invalidCreate = post(roomsPath, user.token(),
                Map.of("name", "非法来源房间", "widthM", 4.0, "depthM", 4.0, "layoutSource", "AUTO"));
        assertThat(invalidCreate.statusCode()).as("非法枚举建房响应=%s", invalidCreate.body()).isEqualTo(400);
        assertThat(json(invalidCreate).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(json(invalidCreate).path("message").asText()).contains("layoutSource");
        assertThat(roomCount(user.householdId())).as("非法枚举不得新增房间").isEqualTo(3);

        // 4) PATCH /rooms/{id} 显式传入保留枚举；未传 layoutSource 的手工修改回到 MANUAL
        HttpResponse<String> patchToScanned = patch(roomsPath + "/" + estimatedRoomId, user.token(),
                Map.of("layoutSource", "SCANNED"));
        assertThat(patchToScanned.statusCode()).as("PATCH SCANNED 响应=%s", patchToScanned.body()).isEqualTo(200);
        assertThat(json(patchToScanned).path("data").path("layoutSource").asText()).isEqualTo("SCANNED");
        assertThat(roomLayoutSource(estimatedRoomId)).isEqualTo("SCANNED");

        HttpResponse<String> patchNameOnly = patch(roomsPath + "/" + estimatedRoomId, user.token(),
                Map.of("name", "手工改名房间"));
        assertThat(patchNameOnly.statusCode()).as("PATCH 改名响应=%s", patchNameOnly.body()).isEqualTo(200);
        assertThat(json(patchNameOnly).path("data").path("layoutSource").asText()).isEqualTo("MANUAL");
        assertThat(roomLayoutSource(estimatedRoomId)).isEqualTo("MANUAL");
        assertThat(findRoom(snapshot(user), estimatedRoomId).path("layoutSource").asText()).isEqualTo("MANUAL");

        HttpResponse<String> patchToEstimated = patch(roomsPath + "/" + estimatedRoomId, user.token(),
                Map.of("widthM", 4.4, "layoutSource", "ESTIMATED"));
        assertThat(patchToEstimated.statusCode()).isEqualTo(200);
        assertThat(roomLayoutSource(estimatedRoomId)).isEqualTo("ESTIMATED");
        assertThat(findRoom(snapshot(user), estimatedRoomId).path("layoutSource").asText()).isEqualTo("ESTIMATED");

        // 5) PATCH 非法枚举 → 400 且原值不变（不做半写入）
        HttpResponse<String> invalidPatch = patch(roomsPath + "/" + estimatedRoomId, user.token(),
                Map.of("layoutSource", "manual"));
        assertThat(invalidPatch.statusCode()).as("非法枚举 PATCH 响应=%s", invalidPatch.body()).isEqualTo(400);
        assertThat(json(invalidPatch).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(roomLayoutSource(estimatedRoomId)).as("被拒绝的非法枚举不得改写原值").isEqualTo("ESTIMATED");
        assertThat(findRoom(snapshot(user), estimatedRoomId).path("layoutSource").asText()).isEqualTo("ESTIMATED");

        // 6) 快照回读归一：历史/直写 NULL 一律按 MANUAL 下发（不出现 null 来源）
        jdbc.update("UPDATE rooms SET layout_source = NULL WHERE id = ?", defaultRoomId);
        assertThat(roomLayoutSource(defaultRoomId)).isNull();
        assertThat(findRoom(snapshot(user), defaultRoomId).path("layoutSource").asText())
                .as("layout_source 为 NULL 的房间快照回读必须归一为 MANUAL")
                .isEqualTo("MANUAL");
    }

    @Test
    @DisplayName("Q10 家具写接口：缺省 MANUAL、显式 SCANNED/ESTIMATED 回读一致、PATCH 未传回 MANUAL、非法枚举 400")
    void furnitureLayoutSourceWriteApisAndSnapshotReadback() {
        NewUser user = registerFresh("fur");
        long roomId = createRoom(user, Map.of("name", "家具房间", "widthM", 5.4, "depthM", 4.8));
        String furnituresPath = "/api/v1/households/" + user.householdId() + "/rooms/" + roomId + "/furnitures";
        String furniturePath = "/api/v1/households/" + user.householdId() + "/furnitures/";

        // 1) POST /furnitures 未传 layoutSource → MANUAL，响应/直连 SQL/快照一致
        HttpResponse<String> defaultRes = post(furnituresPath, user.token(), drawerUnitBody());
        assertThat(defaultRes.statusCode()).as("默认来源家具响应=%s", defaultRes.body()).isEqualTo(200);
        assertThat(json(defaultRes).path("data").path("layoutSource").asText()).isEqualTo("MANUAL");
        long defaultFurnitureId = json(defaultRes).path("data").path("id").asLong();
        assertThat(furnitureLayoutSource(defaultFurnitureId)).isEqualTo("MANUAL");
        assertThat(findFurniture(snapshot(user), defaultFurnitureId).path("layoutSource").asText())
                .isEqualTo("MANUAL");

        // 2) POST /furnitures 显式 SCANNED → 回读一致
        Map<String, Object> scannedBody = new java.util.HashMap<>(drawerUnitBody());
        scannedBody.put("name", "扫描柜 · 上层");
        scannedBody.put("layoutSource", "SCANNED");
        HttpResponse<String> scannedRes = post(furnituresPath, user.token(), scannedBody);
        assertThat(scannedRes.statusCode()).as("SCANNED 家具响应=%s", scannedRes.body()).isEqualTo(200);
        assertThat(json(scannedRes).path("data").path("layoutSource").asText()).isEqualTo("SCANNED");
        long scannedFurnitureId = json(scannedRes).path("data").path("id").asLong();
        assertThat(furnitureLayoutSource(scannedFurnitureId)).isEqualTo("SCANNED");
        assertThat(findFurniture(snapshot(user), scannedFurnitureId).path("layoutSource").asText())
                .isEqualTo("SCANNED");

        // 3) 非法枚举 → 400 统一错误信封，且不落库
        Map<String, Object> invalidBody = new java.util.HashMap<>(drawerUnitBody());
        invalidBody.put("name", "非法来源柜");
        invalidBody.put("layoutSource", "ESTIMATE");
        HttpResponse<String> invalidRes = post(furnituresPath, user.token(), invalidBody);
        assertThat(invalidRes.statusCode()).as("非法枚举家具响应=%s", invalidRes.body()).isEqualTo(400);
        assertThat(json(invalidRes).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(json(invalidRes).path("message").asText()).contains("layoutSource");
        assertThat(furnitureCount(user.householdId())).as("非法枚举不得新增家具").isEqualTo(2);

        // 4) PATCH /furnitures/{id}：显式传入保留；未传 layoutSource 的手工修改回到 MANUAL
        HttpResponse<String> patchToEstimated = patch(furniturePath + scannedFurnitureId, user.token(),
                Map.of("layoutSource", "ESTIMATED"));
        assertThat(patchToEstimated.statusCode()).as("PATCH ESTIMATED 响应=%s", patchToEstimated.body()).isEqualTo(200);
        assertThat(json(patchToEstimated).path("data").path("layoutSource").asText()).isEqualTo("ESTIMATED");
        assertThat(furnitureLayoutSource(scannedFurnitureId)).isEqualTo("ESTIMATED");
        assertThat(findFurniture(snapshot(user), scannedFurnitureId).path("layoutSource").asText())
                .isEqualTo("ESTIMATED");

        HttpResponse<String> patchNameOnly = patch(furniturePath + scannedFurnitureId, user.token(),
                Map.of("name", "手工改名柜"));
        assertThat(patchNameOnly.statusCode()).as("PATCH 家具改名响应=%s", patchNameOnly.body()).isEqualTo(200);
        assertThat(json(patchNameOnly).path("data").path("layoutSource").asText()).isEqualTo("MANUAL");
        assertThat(furnitureLayoutSource(scannedFurnitureId)).isEqualTo("MANUAL");
        assertThat(findFurniture(snapshot(user), scannedFurnitureId).path("layoutSource").asText())
                .isEqualTo("MANUAL");

        // 5) PATCH 非法枚举 → 400 且原值不变
        HttpResponse<String> invalidPatch = patch(furniturePath + scannedFurnitureId, user.token(),
                Map.of("layoutSource", "SCAN"));
        assertThat(invalidPatch.statusCode()).as("非法枚举 PATCH 响应=%s", invalidPatch.body()).isEqualTo(400);
        assertThat(json(invalidPatch).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(furnitureLayoutSource(scannedFurnitureId)).isEqualTo("MANUAL");
    }

    // ------------------------------------------------------------------ Q13

    @Test
    @DisplayName("Q13 吊柜 wall_cabinet：后端校验允许 y=1.75（y-h/2≥0），缺省坐标回退为悬空 1.75，落地家具不变")
    void wallCabinetAcceptsSuspendedHeightAndDefaultsTo175() {
        NewUser user = registerFresh("wall");
        long roomId = createRoom(user, Map.of("name", "厨房", "widthM", 5.0, "depthM", 4.5));
        String furnituresPath = "/api/v1/households/" + user.householdId() + "/rooms/" + roomId + "/furnitures";

        // 显式 y=1.75（ART-03 默认悬空高度，h=0.88 → y - h/2 = 1.31 ≥ 0）必须被后端接受
        long explicitWallId = createFurniture(user, roomId, Map.of(
                "name", "厨房吊柜 · 干货烘焙区",
                "shortName", "干货吊柜",
                "templateType", "wall_cabinet",
                "pos", List.of(-0.35, 1.75, -1.55),
                "size", List.of(2.3, 0.88, 0.55)
        ));
        JsonNode explicitWall = findFurniture(snapshot(user), explicitWallId);
        assertThat(explicitWall.path("pos").get(1).asDouble()).isEqualTo(1.75);
        assertThat(explicitWall.path("pos").get(1).asDouble()
                - explicitWall.path("size").get(1).asDouble() / 2).isGreaterThanOrEqualTo(0.0);
        assertThat(explicitWall.path("layoutSource").asText()).isEqualTo("MANUAL");

        // 未传 pos 时后端回退：wall_cabinet 悬空 y=1.75；落地家具保持既有 0.65 回退
        long fallbackWallId = createFurniture(user, roomId, Map.of(
                "name", "吊柜 · 默认吊挂",
                "shortName", "默认吊柜",
                "templateType", "wall_cabinet"
        ));
        JsonNode fallbackWall = findFurniture(snapshot(user), fallbackWallId);
        assertThat(fallbackWall.path("pos").get(1).asDouble()).isEqualTo(1.75);
        assertThat(fallbackWall.path("size").get(0).asDouble()).isEqualTo(2.30);
        assertThat(fallbackWall.path("size").get(1).asDouble()).isEqualTo(0.88);
        assertThat(fallbackWall.path("size").get(2).asDouble()).isEqualTo(0.55);

        long floorId = createFurniture(user, roomId, Map.of(
                "name", "抽屉柜 · 默认落地",
                "shortName", "默认抽屉柜",
                "templateType", "drawer_unit"
        ));
        assertThat(findFurniture(snapshot(user), floorId).path("pos").get(1).asDouble()).isEqualTo(0.65);
    }

    @Test
    @DisplayName("Q14 rotationY 契约：创建家具不传=0、显式 90 响应与快照回读一致、非法 45→400 且不落库")
    void createFurnitureRotationYContract() {
        NewUser user = registerFresh("rot");
        long roomId = createRoom(user, Map.of("name", "旋转房间", "widthM", 5.0, "depthM", 4.5));
        String furnituresPath = "/api/v1/households/" + user.householdId()
                + "/rooms/" + roomId + "/furnitures";

        // 1) 不传 rotationY → 缺省 0，响应/快照一致
        HttpResponse<String> defaultRes = post(furnituresPath, user.token(), drawerUnitBody());
        assertThat(defaultRes.statusCode()).as("默认朝向家具响应=%s", defaultRes.body()).isEqualTo(200);
        assertThat(json(defaultRes).path("data").path("rotationY").asInt()).isZero();
        long defaultId = json(defaultRes).path("data").path("id").asLong();
        assertThat(findFurniture(snapshot(user), defaultId).path("rotationY").asInt()).isZero();

        // 2) 显式 rotationY=90 → 响应/快照一致
        Map<String, Object> rotatedBody = new java.util.HashMap<>(drawerUnitBody());
        rotatedBody.put("name", "旋转九十度柜");
        rotatedBody.put("rotationY", 90);
        HttpResponse<String> rotatedRes = post(furnituresPath, user.token(), rotatedBody);
        assertThat(rotatedRes.statusCode()).as("90 度家具响应=%s", rotatedRes.body()).isEqualTo(200);
        assertThat(json(rotatedRes).path("data").path("rotationY").asInt()).isEqualTo(90);
        long rotatedId = json(rotatedRes).path("data").path("id").asLong();
        assertThat(findFurniture(snapshot(user), rotatedId).path("rotationY").asInt()).isEqualTo(90);

        // 3) 非法 rotationY=45 → 400 统一错误信封，且不落库
        Map<String, Object> invalidBody = new java.util.HashMap<>(drawerUnitBody());
        invalidBody.put("name", "非法角度柜");
        invalidBody.put("rotationY", 45);
        HttpResponse<String> invalidRes = post(furnituresPath, user.token(), invalidBody);
        assertThat(invalidRes.statusCode()).as("非法角度家具响应=%s", invalidRes.body()).isEqualTo(400);
        assertThat(json(invalidRes).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(json(invalidRes).path("message").asText()).contains("rotationY");
        assertThat(furnitureCount(user.householdId())).as("非法角度不得新增家具").isEqualTo(2);
    }
}
