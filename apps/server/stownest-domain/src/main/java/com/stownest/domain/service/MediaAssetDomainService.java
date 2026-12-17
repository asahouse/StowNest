package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.MediaAssetMapper;
import com.stownest.domain.spi.MediaObjectStoragePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.List;

/**
 * 媒体资产三段式生命周期与屋企隔离校验服务：
 * - TMP：客户端直传至 tmp/households/{householdId}/... 记入台账；
 * - ACTIVE：物品入库或更换照片时内网 S3Client.copyObject 转正至 confirmed/households/{householdId}/{yyyyMM}/... 并清理 tmp/；
 * - DELETED：删物/换图仅标记 DELETED + deleted_at，保留 72 小时 WAL PITR 宽限期后再异步批量删除。
 */
@Service
public class MediaAssetDomainService {

    private static final Logger log = LoggerFactory.getLogger(MediaAssetDomainService.class);
    private static final DateTimeFormatter MONTH_FMT = DateTimeFormatter.ofPattern("yyyyMM");

    public static final String STATUS_TMP = "TMP";
    public static final String STATUS_ACTIVE = "ACTIVE";
    public static final String STATUS_DELETED = "DELETED";

    private final MediaAssetMapper mediaAssetMapper;
    private final MediaObjectStoragePort storagePort;
    private final ItemMapper itemMapper;
    private final CompartmentMapper compartmentMapper;
    private final FurnitureVisibilityService furnitureVisibilityService;

    public MediaAssetDomainService(
            MediaAssetMapper mediaAssetMapper,
            MediaObjectStoragePort storagePort
    ) {
        this(mediaAssetMapper, storagePort, null, null, null);
    }

    @Autowired
    public MediaAssetDomainService(
            MediaAssetMapper mediaAssetMapper,
            @Autowired(required = false) MediaObjectStoragePort storagePort,
            @Autowired(required = false) ItemMapper itemMapper,
            @Autowired(required = false) CompartmentMapper compartmentMapper,
            @Autowired(required = false) FurnitureVisibilityService furnitureVisibilityService
    ) {
        this.mediaAssetMapper = mediaAssetMapper;
        this.storagePort = storagePort;
        this.itemMapper = itemMapper;
        this.compartmentMapper = compartmentMapper;
        this.furnitureVisibilityService = furnitureVisibilityService;
    }

    public static String normalizeAndVerifyHouseholdKey(Long householdId, String rawObjectKey) {
        if (householdId == null || householdId <= 0 || rawObjectKey == null || rawObjectKey.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "媒体对象路径不能为空");
        }
        String key = rawObjectKey.trim();
        if (key.startsWith("/") || key.contains("..") || key.contains("\\") || key.chars().anyMatch(Character::isISOControl)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "非法的媒体对象路径");
        }
        String tmpPrefix = "tmp/households/" + householdId + "/";
        String confirmedPrefix = "confirmed/households/" + householdId + "/";
        if (!key.startsWith(tmpPrefix) && !key.startsWith(confirmedPrefix)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "无权访问其他屋企的媒体对象");
        }
        return key;
    }

    public void recordTmpUpload(Long householdId, String objectKey, String contentType, Long contentLength) {
        String safeKey = normalizeAndVerifyHouseholdKey(householdId, objectKey);
        MediaAssetEntity entity = new MediaAssetEntity();
        entity.setObjectKey(safeKey);
        entity.setHouseholdId(householdId);
        entity.setContentType(contentType);
        entity.setContentLength(contentLength);
        entity.setStatus(STATUS_TMP);
        entity.setCreatedAt(Instant.now());
        mediaAssetMapper.insert(entity);
    }

    public String verifyReadable(Long householdId, String rawObjectKey) {
        return verifyReadable(householdId, rawObjectKey, null);
    }

    public String verifyReadable(Long householdId, String rawObjectKey, Long viewerUserId) {
        String safeKey = normalizeAndVerifyHouseholdKey(householdId, rawObjectKey);
        MediaAssetEntity existing = mediaAssetMapper.findByObjectKey(safeKey);
        if (existing != null) {
            if (!householdId.equals(existing.getHouseholdId())) {
                throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "无权访问其他屋企的媒体对象");
            }
            if (existing.getRefItemId() != null
                    && furnitureVisibilityService != null
                    && itemMapper != null
                    && compartmentMapper != null) {
                ItemEntity item = itemMapper.selectById(existing.getRefItemId());
                if (item != null && householdId.equals(item.getHouseholdId())) {
                    CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
                    if (comp == null || !householdId.equals(comp.getHouseholdId())) {
                        throw new BizException(ErrorCode.FORBIDDEN, "无权访问该受限家具关联媒体");
                    }
                    furnitureVisibilityService.requireVisibleFurniture(householdId, comp.getFurnitureId(), viewerUserId);
                }
            }
            if (STATUS_DELETED.equals(existing.getStatus())) {
                throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "媒体对象已删除");
            }
        }
        return safeKey;
    }

    public String confirmAndBindToItem(Long householdId, Long itemId, String rawObjectKey) {
        String sourceKey = normalizeAndVerifyHouseholdKey(householdId, rawObjectKey);
        String tmpPrefix = "tmp/households/" + householdId + "/";
        String confirmedPrefix = "confirmed/households/" + householdId + "/";

        Instant now = Instant.now();
        if (sourceKey.startsWith(confirmedPrefix)) {
            upsertActiveRecord(sourceKey, sourceKey, householdId, itemId, now);
            return sourceKey;
        }

        if (!sourceKey.startsWith(tmpPrefix)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "无权绑定其他屋企的媒体对象");
        }

        String tail = extractFilename(sourceKey);
        String monthPart = YearMonth.now(ZoneOffset.UTC).format(MONTH_FMT);
        String targetKey = confirmedPrefix + monthPart + "/" + tail;

        if (storagePort != null) {
            storagePort.copyObject(sourceKey, targetKey);
            try {
                storagePort.deleteObject(sourceKey);
            } catch (Exception ex) {
                log.warn("Copied {} -> {} but deleting temporary object failed: {}", sourceKey, targetKey, ex.getMessage());
            }
        }

        upsertActiveRecord(sourceKey, targetKey, householdId, itemId, now);
        return targetKey;
    }

    /**
     * 删物语义：该物品绑定的全部活跃媒体均置 DELETED（含 photo_url 对应的那一行）。
     * 换图请用 {@link #markObjectDeleted(Long, String)}；切勿用本方法，否则会误删刚转正的新图。
     */
    public void markItemMediaDeleted(Long householdId, Long itemId, String rawObjectKey) {
        Instant now = Instant.now();
        if (rawObjectKey != null && !rawObjectKey.isBlank()) {
            softDeleteObjectKey(householdId, itemId, rawObjectKey, now);
        }
        if (itemId != null) {
            // 删物语义：该物品绑定的全部活跃媒体一并淘汰
            mediaAssetMapper.markItemMediaDeleted(householdId, itemId, now);
        }
    }

    /**
     * 换图语义：只淘汰旧图单行，不影响同一物品新绑定的图片。
     * 旧图台账不存在时补一条 DELETED tombstone，交由 72h GC 物理清理。
     */
    public void markObjectDeleted(Long householdId, String rawObjectKey) {
        softDeleteObjectKey(householdId, null, rawObjectKey, Instant.now());
    }

    /**
     * 换图收尾：淘汰该物品除 {@code keepObjectKey}（刚转正的新图）之外的全部活跃绑定媒体，
     * 保证新图始终为 ACTIVE。
     */
    public void markItemMediaDeletedExcluding(Long householdId, Long itemId, String keepObjectKey) {
        if (itemId == null) {
            return;
        }
        Instant now = Instant.now();
        if (keepObjectKey == null || keepObjectKey.isBlank()) {
            // 防御：无保留对象时不猜测要删哪些行（误删新图代价远高于漏删）
            log.warn("Skip media exclusion sweep for item {}: keepObjectKey is blank", itemId);
            return;
        }
        String keepKey = normalizeAndVerifyHouseholdKey(householdId, keepObjectKey);
        mediaAssetMapper.markItemMediaDeletedExcluding(householdId, itemId, keepKey, now);
    }

    private void softDeleteObjectKey(Long householdId, Long itemId, String rawObjectKey, Instant now) {
        if (rawObjectKey == null || rawObjectKey.isBlank()) {
            // 边界：无旧图时不做任何删除，也不报错
            return;
        }
        String safeKey = normalizeAndVerifyHouseholdKey(householdId, rawObjectKey);
        int updated = mediaAssetMapper.markObjectDeleted(householdId, safeKey, now);
        if (updated == 0 && mediaAssetMapper.findByObjectKey(safeKey) == null) {
            MediaAssetEntity tombstone = new MediaAssetEntity();
            tombstone.setObjectKey(safeKey);
            tombstone.setHouseholdId(householdId);
            tombstone.setRefItemId(itemId);
            tombstone.setStatus(STATUS_DELETED);
            tombstone.setCreatedAt(now);
            tombstone.setDeletedAt(now);
            mediaAssetMapper.insert(tombstone);
        }
    }

    private void upsertActiveRecord(
            String sourceKey,
            String targetKey,
            Long householdId,
            Long itemId,
            Instant now
    ) {
        MediaAssetEntity existing = mediaAssetMapper.findByObjectKey(sourceKey);
        if (existing != null) {
            if (!householdId.equals(existing.getHouseholdId())) {
                throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "媒体对象归属与当前屋企不一致");
            }
            mediaAssetMapper.update(
                    null,
                    new LambdaUpdateWrapper<MediaAssetEntity>()
                            .eq(MediaAssetEntity::getId, existing.getId())
                            .eq(MediaAssetEntity::getHouseholdId, householdId)
                            .set(MediaAssetEntity::getObjectKey, targetKey)
                            .set(MediaAssetEntity::getRefItemId, itemId)
                            .set(MediaAssetEntity::getStatus, STATUS_ACTIVE)
                            .set(MediaAssetEntity::getConfirmedAt, now)
                            .set(MediaAssetEntity::getDeletedAt, null)
            );
            return;
        }

        List<MediaAssetEntity> duplicates = mediaAssetMapper.selectList(
                new LambdaQueryWrapper<MediaAssetEntity>()
                        .eq(MediaAssetEntity::getObjectKey, targetKey)
        );
        if (duplicates != null && !duplicates.isEmpty()) {
            MediaAssetEntity target = duplicates.getFirst();
            if (!householdId.equals(target.getHouseholdId())) {
                throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "媒体对象归属与当前屋企不一致");
            }
            mediaAssetMapper.update(
                    null,
                    new LambdaUpdateWrapper<MediaAssetEntity>()
                            .eq(MediaAssetEntity::getId, target.getId())
                            .set(MediaAssetEntity::getRefItemId, itemId)
                            .set(MediaAssetEntity::getStatus, STATUS_ACTIVE)
                            .set(MediaAssetEntity::getConfirmedAt, now)
                            .set(MediaAssetEntity::getDeletedAt, null)
            );
            return;
        }

        MediaAssetEntity active = new MediaAssetEntity();
        active.setObjectKey(targetKey);
        active.setHouseholdId(householdId);
        active.setRefItemId(itemId);
        active.setStatus(STATUS_ACTIVE);
        active.setCreatedAt(now);
        active.setConfirmedAt(now);
        mediaAssetMapper.insert(active);
    }

    private static String extractFilename(String key) {
        int slash = key.lastIndexOf('/');
        String tail = slash >= 0 ? key.substring(slash + 1) : key;
        return tail.isBlank() ? "media.jpg" : tail;
    }
}
