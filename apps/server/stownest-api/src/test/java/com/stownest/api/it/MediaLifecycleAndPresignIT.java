package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.MediaAssetMapper;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.MediaAssetDomainService;
import com.stownest.domain.service.MediaOrphanGcJob;
import com.stownest.domain.spi.MediaObjectStoragePort;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.net.http.HttpResponse;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.verify;

/**
 * 媒体资产全链路集成测试（ARCH-05 + 换图 P1 修复回归）：
 * presign 强校验 → TMP → ACTIVE → 换图（新图 ACTIVE / 旧图 DELETED）→ 删物 DELETED → GC 不误删在用媒体。
 */
class MediaLifecycleAndPresignIT extends AbstractStownestIT {

    private static final long HOUSEHOLD_ID = 1001L;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private MediaAssetDomainService mediaAssetDomainService;

    @Autowired
    private MediaAssetMapper mediaAssetMapper;

    @Autowired
    private ItemDomainService itemDomainService;

    @Autowired
    private MediaOrphanGcJob mediaOrphanGcJob;

    @MockitoBean
    private MediaObjectStoragePort storagePort;

    private String login(String username) {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", username, "password", "stownest123", "deviceType", "WEB")));
        assertThat(res.statusCode()).isEqualTo(200);
        return json(res).path("data").path("token").asText();
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private HttpResponse<String> presign(String token, Map<String, Object> body) {
        return http("POST", "/api/v1/households/" + HOUSEHOLD_ID + "/media/presign", token, writeJson(body));
    }

    private HttpResponse<String> presignRead(String token, long householdId, String objectKey) {
        return http("GET", "/api/v1/households/" + householdId + "/media/presign-read?objectKey=" + objectKey, token, null);
    }

    private Map<String, Object> media(String filename, String contentType, long contentLength) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("filename", filename);
        body.put("contentType", contentType);
        body.put("contentLength", contentLength);
        return body;
    }

    private String statusOf(String objectKey) {
        List<String> rows = jdbc.queryForList(
                "SELECT status FROM media_assets WHERE object_key = ?", String.class, objectKey);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private String activeKeyOf(String itemId) {
        List<String> rows = jdbc.queryForList(
                "SELECT object_key FROM media_assets WHERE ref_item_id = ? AND status = 'ACTIVE'",
                String.class, Long.parseLong(itemId));
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    @Test
    @DisplayName("presign 强校验 contentLength（1B~10MB）与 MIME 白名单，越界/非白名单均 4xx")
    void presignEnforcesContentLengthAndMimeWhitelist() {
        String token = login("demo");

        assertThat(presign(token, media("a.jpg", "image/jpeg", 20480)).statusCode()).isEqualTo(200);
        assertThat(presign(token, media("a.jpg", "image/jpeg", 0)).statusCode()).isEqualTo(400);
        assertThat(presign(token, media("a.jpg", "image/jpeg", 10_485_761L)).statusCode()).isEqualTo(400);
        assertThat(presign(token, media("a.jpg", "image/jpeg", -1L)).statusCode()).isEqualTo(400);
        assertThat(presign(token, Map.of("filename", "a.jpg", "contentType", "image/jpeg")).statusCode()).isEqualTo(400);

        assertThat(presign(token, media("a.exe", "application/x-msdownload", 100)).statusCode()).isEqualTo(400);
        assertThat(presign(token, media("a.txt", "text/plain", 100)).statusCode()).isEqualTo(400);

        // 边界内成功 + 台账记 TMP
        HttpResponse<String> ok = presign(token, media("scan.heic", "image/heic", 10_485_760L));
        assertThat(ok.statusCode()).isEqualTo(200);
        String objectKey = json(ok).path("data").path("objectKey").asText();
        assertThat(objectKey).startsWith("tmp/households/1001/");
        assertThat(statusOf(objectKey)).isEqualTo("TMP");

        // 跨屋企读取 TMP/ACTIVE 对象必须 403；路径穿越同样 403
        assertThat(presignRead(token, 1002L, objectKey).statusCode()).isEqualTo(403);
        assertThat(presignRead(token, HOUSEHOLD_ID, "confirmed/households/1001/../1002/evil.jpg").statusCode())
                .isEqualTo(403);
    }

    @Test
    @DisplayName("媒体闭环：TMP → ACTIVE → 换图（新图 ACTIVE / 旧图 DELETED）→ 删物 DELETED，且 GC 不误删在用媒体")
    void mediaLifecycleFromTmpToActiveAndReplacement() {
        String token = login("demo");

        // 1) 第一次上传：TMP → 入库后转正 ACTIVE
        String firstKey = json(presign(token, media("photo-1.jpg", "image/jpeg", 2048)))
                .path("data").path("objectKey").asText();
        assertThat(statusOf(firstKey)).isEqualTo("TMP");

        ItemDomainService.MutationResult created = itemDomainService.createItem(
                HOUSEHOLD_ID, 1L, 10003L, "IT 媒体闭环物品", "日用", null, null, false, firstKey);
        String itemId = created.item().id();
        String firstActive = activeKeyOf(itemId);

        assertThat(firstActive).startsWith("confirmed/households/1001/").isNotEqualTo(firstKey);
        assertThat(statusOf(firstActive)).isEqualTo("ACTIVE");
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM media_assets WHERE object_key = ?", Integer.class, firstKey))
                .as("tmp/ 台账行在转正后迁走，不应残留 TMP 行")
                .isZero();
        verify(storagePort, atLeastOnce()).copyObject(anyString(), anyString());
        assertThat(presignRead(token, HOUSEHOLD_ID, firstActive).statusCode()).isEqualTo(200);

        // 2) 换图：新图 ACTIVE 且可读，旧图 DELETED 且 404（P1 回归核心）
        String secondKey = json(presign(token, media("photo-2.jpg", "image/png", 4096)))
                .path("data").path("objectKey").asText();
        itemDomainService.updateItemPhoto(HOUSEHOLD_ID, Long.parseLong(itemId), 1L, secondKey);
        String secondActive = activeKeyOf(itemId);

        assertThat(secondActive).isNotEqualTo(firstActive);
        assertThat(statusOf(secondActive)).isEqualTo("ACTIVE");
        assertThat(presignRead(token, HOUSEHOLD_ID, secondActive).statusCode()).isEqualTo(200);

        assertThat(statusOf(firstActive)).isEqualTo("DELETED");
        assertThat(jdbc.queryForObject(
                "SELECT deleted_at IS NOT NULL FROM media_assets WHERE object_key = ?", Boolean.class, firstActive))
                .isTrue();
        assertThat(presignRead(token, HOUSEHOLD_ID, firstActive).statusCode()).isEqualTo(404);

        // 3) 重复提交同一 objectKey 不自删
        itemDomainService.updateItemPhoto(HOUSEHOLD_ID, Long.parseLong(itemId), 1L, secondActive);
        assertThat(statusOf(secondActive)).isEqualTo("ACTIVE");
        assertThat(presignRead(token, HOUSEHOLD_ID, secondActive).statusCode()).isEqualTo(200);

        // 4) 同屋企另一件在用媒体：删物/GC 都不能波及
        String keeperKey = json(presign(token, media("keep.jpg", "image/jpeg", 1024)))
                .path("data").path("objectKey").asText();
        ItemDomainService.MutationResult keeper = itemDomainService.createItem(
                HOUSEHOLD_ID, 1L, 10003L, "IT 在用媒体保留物品", "日用", null, null, false, keeperKey);
        String keeperActive = activeKeyOf(keeper.item().id());

        itemDomainService.deleteItem(HOUSEHOLD_ID, Long.parseLong(itemId), 1L);
        assertThat(statusOf(secondActive)).isEqualTo("DELETED");
        assertThat(presignRead(token, HOUSEHOLD_ID, secondActive).statusCode()).isEqualTo(404);
        assertThat(statusOf(keeperActive)).isEqualTo("ACTIVE");
        assertThat(presignRead(token, HOUSEHOLD_ID, keeperActive).statusCode()).isEqualTo(200);

        // 5) GC 任务：72h 宽限期内的 DELETED 不清理，ACTIVE 更不在候选集
        int cleaned = mediaOrphanGcJob.cleanupExpiredDeletedObjects();
        assertThat(cleaned).isZero();
        assertThat(statusOf(keeperActive)).isEqualTo("ACTIVE");
        assertThat(statusOf(secondActive)).isEqualTo("DELETED");

        List<MediaAssetEntity> tmpCandidates = mediaAssetMapper.findExpiredTmpAssets(
                java.time.Instant.now().minus(java.time.Duration.ofHours(24)), 200);
        assertThat(tmpCandidates).noneSatisfy(row -> assertThat(row.getObjectKey()).isEqualTo(keeperActive));

        // 6) 越权结束：别人的屋企读不到本屋企媒体
        assertThat(presignRead(token, 1002L, keeperActive).statusCode()).isEqualTo(403);

        itemDomainService.deleteItem(HOUSEHOLD_ID, Long.parseLong(keeper.item().id()), 1L);
        assertThat(statusOf(keeperActive)).isEqualTo("DELETED");

        assertThatThrownBy(() -> mediaAssetDomainService.verifyReadable(HOUSEHOLD_ID, keeperActive))
                .hasMessageContaining("删除");
    }
}
