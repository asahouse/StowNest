package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.event.ItemEmbeddingRequestedEvent;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.ItemMapper.HybridSearchRow;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.util.ItemIconKeys;
import com.stownest.domain.util.PgVectorUtils;
import org.apache.skywalking.apm.toolkit.trace.Tag;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

@Service
public class ItemDomainService {

    private static final Logger log = LoggerFactory.getLogger(ItemDomainService.class);

    /** 入库数量缺省值（与 API 契约、{@code items.quantity DEFAULT 1} 一致）。 */
    public static final int DEFAULT_ITEM_QUANTITY = 1;

    /** 入库数量业务上限（与 {@code CreateItemRequest} 的 {@code @Max} 同源）。 */
    public static final int MAX_ITEM_QUANTITY = 999;

    private final ItemMapper itemMapper;
    private final CompartmentMapper compartmentMapper;
    private final FurnitureMapper furnitureMapper;
    private final RoomMapper roomMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final ActivityLogMapper activityLogMapper;
    private final SpaceDomainService spaceDomainService;
    private final EmbeddingPort embeddingPort;
    private final ApplicationEventPublisher eventPublisher;
    private final TransactionTemplate readOnlyTxTemplate;
    private final MediaAssetDomainService mediaAssetDomainService;

    public ItemDomainService(
            ItemMapper itemMapper,
            CompartmentMapper compartmentMapper,
            FurnitureMapper furnitureMapper,
            RoomMapper roomMapper,
            HouseholdMemberMapper householdMemberMapper,
            ActivityLogMapper activityLogMapper,
            SpaceDomainService spaceDomainService,
            EmbeddingPort embeddingPort
    ) {
        this(
                itemMapper,
                compartmentMapper,
                furnitureMapper,
                roomMapper,
                householdMemberMapper,
                activityLogMapper,
                spaceDomainService,
                embeddingPort,
                null,
                null,
                null
        );
    }

    public ItemDomainService(
            ItemMapper itemMapper,
            CompartmentMapper compartmentMapper,
            FurnitureMapper furnitureMapper,
            RoomMapper roomMapper,
            HouseholdMemberMapper householdMemberMapper,
            ActivityLogMapper activityLogMapper,
            SpaceDomainService spaceDomainService,
            EmbeddingPort embeddingPort,
            ApplicationEventPublisher eventPublisher,
            PlatformTransactionManager transactionManager
    ) {
        this(
                itemMapper,
                compartmentMapper,
                furnitureMapper,
                roomMapper,
                householdMemberMapper,
                activityLogMapper,
                spaceDomainService,
                embeddingPort,
                eventPublisher,
                transactionManager,
                null
        );
    }

    @Autowired
    public ItemDomainService(
            ItemMapper itemMapper,
            CompartmentMapper compartmentMapper,
            FurnitureMapper furnitureMapper,
            RoomMapper roomMapper,
            HouseholdMemberMapper householdMemberMapper,
            ActivityLogMapper activityLogMapper,
            SpaceDomainService spaceDomainService,
            EmbeddingPort embeddingPort,
            @Autowired(required = false) ApplicationEventPublisher eventPublisher,
            @Autowired(required = false) PlatformTransactionManager transactionManager,
            @Autowired(required = false) MediaAssetDomainService mediaAssetDomainService
    ) {
        this.itemMapper = itemMapper;
        this.compartmentMapper = compartmentMapper;
        this.furnitureMapper = furnitureMapper;
        this.roomMapper = roomMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.activityLogMapper = activityLogMapper;
        this.spaceDomainService = spaceDomainService;
        this.embeddingPort = embeddingPort;
        this.eventPublisher = eventPublisher;
        this.mediaAssetDomainService = mediaAssetDomainService;
        if (transactionManager != null) {
            TransactionTemplate tpl = new TransactionTemplate(transactionManager);
            tpl.setReadOnly(true);
            tpl.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRED);
            this.readOnlyTxTemplate = tpl;
        } else {
            this.readOnlyTxTemplate = null;
        }
    }

    public record SearchHitDto(
            String id,
            String compartmentId,
            String name,
            String category,
            LocalDate expireAt,
            boolean seasonal,
            String roomName,
            String furnitureName
    ) {
    }

    public record MutationResult(
            ItemDto item,
            int snapshotVersion,
            String actorName,
            String summary
    ) {
    }

    public List<ItemDto> listItems(Long householdId, String filter) {
        LambdaQueryWrapper<ItemEntity> qw = new LambdaQueryWrapper<ItemEntity>()
                .eq(ItemEntity::getHouseholdId, householdId);
        if ("expiry".equalsIgnoreCase(filter)) {
            qw.isNotNull(ItemEntity::getExpireAt)
                    .le(ItemEntity::getExpireAt, LocalDate.now().plusDays(30))
                    .orderByAsc(ItemEntity::getExpireAt);
        } else if ("seasonal".equalsIgnoreCase(filter)) {
            qw.eq(ItemEntity::getSeasonal, true);
        } else if ("taken".equalsIgnoreCase(filter)) {
            qw.isNotNull(ItemEntity::getTakenByUserId);
        } else {
            qw.orderByDesc(ItemEntity::getId);
        }

        List<ItemEntity> entities = itemMapper.selectList(qw);
        Map<Long, String> memberNames = loadMemberNames(householdId);
        return entities.stream().map(e -> toDto(e, memberNames)).toList();
    }

    @Trace(operationName = "DomainHybridSearch")
    @Tag(key = "householdId", value = "arg[0]")
    public List<SearchHitDto> searchItems(Long householdId, String query) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        String trimmed = query.trim();
        String vectorLiteral = resolveSearchVectorLiteral(householdId, trimmed);
        List<HybridSearchRow> rows = readOnlyTxTemplate != null
                ? readOnlyTxTemplate.execute(status -> executeHybridSearch(householdId, trimmed, vectorLiteral))
                : executeHybridSearch(householdId, trimmed, vectorLiteral);
        if (rows == null || rows.isEmpty()) {
            return List.of();
        }
        return rows.stream().map(row -> new SearchHitDto(
                String.valueOf(row.getId()),
                String.valueOf(row.getCompartmentId()),
                row.getName(),
                row.getCategory(),
                row.getExpireAt(),
                Boolean.TRUE.equals(row.getSeasonal()),
                row.getRoomName() != null ? row.getRoomName() : "",
                row.getFurnitureName() != null ? row.getFurnitureName() : ""
        )).toList();
    }

    private String resolveSearchVectorLiteral(Long householdId, String query) {
        try {
            var emb = embeddingPort.embedText(householdId, query);
            return emb != null ? PgVectorUtils.toPgVectorLiteral(emb.vector()) : null;
        } catch (Exception ex) {
            log.warn("Embedding failed for search query in household {}, falling back to keyword-only search: {}",
                    householdId, ex.getMessage());
            return null;
        }
    }

    private List<HybridSearchRow> executeHybridSearch(Long householdId, String query, String vectorLiteral) {
        itemMapper.enableHnswIterativeScan();
        return itemMapper.hybridSearch(householdId, query, vectorLiteral, 20);
    }

    /**
     * 入库新物品。{@code seasonal} 为可空布尔（与 API 契约一致）：null/缺省一律按 {@code false} 落库。
     *
     * <p>不传 {@code iconKey}/{@code quantity} 的调用点（旧客户端语义）行为与历史版本逐字节一致：
     * {@code icon = expireAt ? 'sparkles' : 'package'}、{@code quantity = 1}。
     */
    @Transactional
    public MutationResult createItem(
            Long householdId,
            Long userId,
            Long compartmentId,
            String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            Boolean seasonal
    ) {
        return createItem(householdId, userId, compartmentId, name, category, expireDays, expireAt, seasonal, null, null, null);
    }

    /**
     * 带照片对象的入库（{@code iconKey}/{@code quantity} 走缺省口径）。
     */
    @Transactional
    public MutationResult createItem(
            Long householdId,
            Long userId,
            Long compartmentId,
            String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            Boolean seasonal,
            String photoObjectKey
    ) {
        return createItem(householdId, userId, compartmentId, name, category, expireDays, expireAt, seasonal,
                photoObjectKey, null, null);
    }

    /**
     * 入库新物品（含扫描结果字段落库）。
     *
     * <p>扫描候选字段口径（P0-1 OBS-1/OBS-2）：
     * <ul>
     *   <li>{@code iconKey}：命中 {@link com.stownest.domain.util.ItemIconKeys} 白名单才落库；
     *       null/空白/未收录键一律回退既有派生规则 {@code expireAt != null ? 'sparkles' : 'package'}，
     *       不抛异常、不 500（非法值不得阻断入库）；</li>
     *   <li>{@code quantity}：null/缺省落库 {@value #DEFAULT_ITEM_QUANTITY}；越界值防御性夹到
     *       [{@value #DEFAULT_ITEM_QUANTITY}, {@value #MAX_ITEM_QUANTITY}]（HTTP 入参越界已由
     *       {@code @Min/@Max} 提前返回 400，这里的夹取只兜内部调用点，保证 {@code items.quantity} 恒定合法）。</li>
     * </ul>
     */
    @Transactional
    public MutationResult createItem(
            Long householdId,
            Long userId,
            Long compartmentId,
            String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            Boolean seasonal,
            String photoObjectKey,
            String iconKey,
            Integer quantity
    ) {
        boolean seasonFlag = Boolean.TRUE.equals(seasonal);
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
        }

        LocalDate resolvedExpireAt = expireAt != null
                ? expireAt
                : (expireDays != null && expireDays > 0 ? LocalDate.now().plusDays(expireDays) : null);

        ItemEntity item = new ItemEntity();
        item.setHouseholdId(householdId);
        item.setCompartmentId(compartmentId);
        item.setName(name.trim());
        item.setCategory(category != null && !category.isBlank() ? category.trim() : (seasonFlag ? "换季" : "日用"));
        String whitelistedIcon = ItemIconKeys.normalize(iconKey);
        item.setIcon(whitelistedIcon != null
                ? whitelistedIcon
                : (resolvedExpireAt != null ? "sparkles" : "package"));
        item.setQuantity(normalizeQuantity(quantity));
        item.setExpireAt(resolvedExpireAt);
        item.setSeasonal(seasonFlag);
        item.setUpdatedBy(userId);
        item.setVersion(1);
        itemMapper.insert(item);

        if (photoObjectKey != null && !photoObjectKey.isBlank()) {
            String confirmedKey = mediaAssetDomainService != null
                    ? mediaAssetDomainService.confirmAndBindToItem(householdId, item.getId(), photoObjectKey)
                    : MediaAssetDomainService.normalizeAndVerifyHouseholdKey(householdId, photoObjectKey);
            item.setPhotoUrl(confirmedKey);
            itemMapper.update(
                    null,
                    new LambdaUpdateWrapper<ItemEntity>()
                            .eq(ItemEntity::getId, item.getId())
                            .eq(ItemEntity::getHouseholdId, householdId)
                            .set(ItemEntity::getPhotoUrl, confirmedKey)
            );
        }

        publishEmbeddingRequest(householdId, item);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        String locationLabel = resolveLocationLabel(comp);
        String summary = "AI 拍照入库了「" + item.getName() + "」";

        recordLog(householdId, userId, actorName, "ADD", summary, locationLabel);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult updateItemPhoto(Long householdId, Long itemId, Long userId, String newPhotoObjectKey) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        String oldPhotoUrl = item.getPhotoUrl();
        String confirmedKey = mediaAssetDomainService != null
                ? mediaAssetDomainService.confirmAndBindToItem(householdId, itemId, newPhotoObjectKey)
                : MediaAssetDomainService.normalizeAndVerifyHouseholdKey(householdId, newPhotoObjectKey);

        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        Instant now = Instant.now();
        int updated = itemMapper.update(
                null,
                new LambdaUpdateWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
                        .eq(ItemEntity::getVersion, currentVer)
                        .set(ItemEntity::getPhotoUrl, confirmedKey)
                        .set(ItemEntity::getUpdatedBy, userId)
                        .set(ItemEntity::getUpdatedAt, now)
                        .set(ItemEntity::getVersion, currentVer + 1)
        );
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        // 乐观锁通过后再淘汰旧图：仅按旧 object_key 单行置 DELETED，并清理该物品残留绑定，
        // 刚转正的 confirmedKey 始终保持 ACTIVE（换图不再误删新图台账、不再触发 72h 物理删除）。
        if (mediaAssetDomainService != null) {
            retirePreviousPhoto(householdId, itemId, oldPhotoUrl, confirmedKey);
        }

        item.setPhotoUrl(confirmedKey);
        item.setUpdatedBy(userId);
        item.setUpdatedAt(now);
        item.setVersion(currentVer + 1);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
        String summary = "更新了「" + item.getName() + "」照片";
        recordLog(householdId, userId, actorName, "UPDATE", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    private void retirePreviousPhoto(Long householdId, Long itemId, String oldPhotoUrl, String confirmedKey) {
        if (oldPhotoUrl != null && !oldPhotoUrl.isBlank() && !oldPhotoUrl.equals(confirmedKey)) {
            mediaAssetDomainService.markObjectDeleted(householdId, oldPhotoUrl);
        }
        mediaAssetDomainService.markItemMediaDeletedExcluding(householdId, itemId, confirmedKey);
    }

    @Transactional
    public MutationResult deleteItem(Long householdId, Long itemId, Long userId) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        if (mediaAssetDomainService != null) {
            mediaAssetDomainService.markItemMediaDeleted(householdId, itemId, item.getPhotoUrl());
        }
        int deleted = itemMapper.delete(
                new LambdaQueryWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
        );
        if (deleted == 0) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "物品不存在或已被删除");
        }

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
        String summary = "删除了「" + item.getName() + "」";
        recordLog(householdId, userId, actorName, "DELETE", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult updateItem(
            Long householdId,
            Long itemId,
            Long userId,
            String name,
            String category,
            LocalDate expireAt,
            Boolean seasonal,
            Long compartmentId,
            Integer expectedVersion
    ) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        if (expectedVersion != null && !expectedVersion.equals(currentVer)) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        Long targetCompId = compartmentId != null ? compartmentId : item.getCompartmentId();
        CompartmentEntity comp = compartmentMapper.selectById(targetCompId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
        }

        String nextName = (name != null && !name.isBlank()) ? name.trim() : item.getName();
        String nextCategory = (category != null && !category.isBlank()) ? category.trim() : item.getCategory();
        boolean nextSeasonal = seasonal != null ? seasonal : Boolean.TRUE.equals(item.getSeasonal());
        boolean textChanged = !Objects.equals(nextName, item.getName()) || !Objects.equals(nextCategory, item.getCategory());
        Instant now = Instant.now();

        LambdaUpdateWrapper<ItemEntity> uw = new LambdaUpdateWrapper<ItemEntity>()
                .eq(ItemEntity::getId, itemId)
                .eq(ItemEntity::getHouseholdId, householdId)
                .eq(ItemEntity::getVersion, currentVer)
                .set(ItemEntity::getName, nextName)
                .set(ItemEntity::getCategory, nextCategory)
                .set(ItemEntity::getCompartmentId, targetCompId)
                .set(ItemEntity::getExpireAt, expireAt)
                .set(ItemEntity::getSeasonal, nextSeasonal)
                .set(ItemEntity::getUpdatedBy, userId)
                .set(ItemEntity::getUpdatedAt, now)
                .set(ItemEntity::getVersion, currentVer + 1);
        if (textChanged) {
            uw.set(ItemEntity::getEmbeddingModelVersion, null);
        }

        int updated = itemMapper.update(null, uw);
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        item.setName(nextName);
        item.setCategory(nextCategory);
        item.setCompartmentId(targetCompId);
        item.setExpireAt(expireAt);
        item.setSeasonal(nextSeasonal);
        item.setUpdatedBy(userId);
        item.setUpdatedAt(now);
        item.setVersion(currentVer + 1);

        if (textChanged) {
            publishEmbeddingRequest(householdId, item);
        }

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        String summary = "更新了「" + item.getName() + "」";
        recordLog(householdId, userId, actorName, "UPDATE", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    private void publishEmbeddingRequest(Long householdId, ItemEntity item) {
        if (eventPublisher != null && item.getId() != null) {
            eventPublisher.publishEvent(new ItemEmbeddingRequestedEvent(
                    householdId,
                    item.getId(),
                    item.getName() + " " + item.getCategory()
            ));
        }
    }

    @Transactional
    public MutationResult takeItem(Long householdId, Long itemId, Long userId) {
        return takeItem(householdId, itemId, userId, null);
    }

    @Transactional
    public MutationResult takeItem(Long householdId, Long itemId, Long userId, Integer expectedVersion) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        if (item.getTakenByUserId() != null) {
            throw new BizException(ErrorCode.CONFLICT, "该物品已被家人拿走，请刷新后查看");
        }
        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        if (expectedVersion != null && !expectedVersion.equals(currentVer)) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        Instant now = Instant.now();
        int updated = itemMapper.update(
                null,
                new LambdaUpdateWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
                        .eq(ItemEntity::getVersion, currentVer)
                        .isNull(ItemEntity::getTakenByUserId)
                        .set(ItemEntity::getTakenByUserId, userId)
                        .set(ItemEntity::getTakenAt, now)
                        .set(ItemEntity::getUpdatedBy, userId)
                        .set(ItemEntity::getUpdatedAt, now)
                        .set(ItemEntity::getVersion, currentVer + 1)
        );
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        item.setTakenByUserId(userId);
        item.setTakenAt(now);
        item.setUpdatedBy(userId);
        item.setUpdatedAt(now);
        item.setVersion(currentVer + 1);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
        String summary = "拿走了「" + item.getName() + "」";
        recordLog(householdId, userId, actorName, "TAKE", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult returnItem(Long householdId, Long itemId, Long userId) {
        return returnItem(householdId, itemId, userId, null);
    }

    @Transactional
    public MutationResult returnItem(Long householdId, Long itemId, Long userId, Integer expectedVersion) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        if (item.getTakenByUserId() == null) {
            throw new BizException(ErrorCode.CONFLICT, "该物品目前在位，无需重复放回");
        }
        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        if (expectedVersion != null && !expectedVersion.equals(currentVer)) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        Instant now = Instant.now();
        // 显式置空 taken_by_user_id 且在 WHERE 校验 version 与 taken_by_user_id IS NOT NULL
        int updated = itemMapper.update(
                null,
                new LambdaUpdateWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
                        .eq(ItemEntity::getVersion, currentVer)
                        .isNotNull(ItemEntity::getTakenByUserId)
                        .set(ItemEntity::getTakenByUserId, null)
                        .set(ItemEntity::getTakenAt, null)
                        .set(ItemEntity::getUpdatedBy, userId)
                        .set(ItemEntity::getUpdatedAt, now)
                        .set(ItemEntity::getVersion, currentVer + 1)
        );
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        item.setTakenByUserId(null);
        item.setTakenAt(null);
        item.setUpdatedBy(userId);
        item.setUpdatedAt(now);
        item.setVersion(currentVer + 1);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
        String summary = "放回了「" + item.getName() + "」";
        recordLog(householdId, userId, actorName, "RETURN", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    private ItemEntity requireHouseholdItem(Long householdId, Long itemId) {
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null || !householdId.equals(item.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "物品不存在或不属于当前屋企");
        }
        return item;
    }

    private Map<Long, String> loadMemberNames(Long householdId) {
        return householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>().eq(HouseholdMemberEntity::getHouseholdId, householdId)
        ).stream().collect(Collectors.toMap(
                HouseholdMemberEntity::getUserId,
                HouseholdMemberEntity::getDisplayName,
                (a, b) -> a
        ));
    }

    private String resolveLocationLabel(CompartmentEntity comp) {
        if (comp == null) return "";
        FurnitureEntity fur = furnitureMapper.selectById(comp.getFurnitureId());
        if (fur == null) return comp.getName();
        RoomEntity room = roomMapper.selectById(fur.getRoomId());
        return (room != null ? room.getName() + " · " : "") + fur.getShortName();
    }

    private void recordLog(Long householdId, Long userId, String actorName, String actionType, String summary, String loc) {
        ActivityLogEntity log = new ActivityLogEntity();
        log.setHouseholdId(householdId);
        // V7：审计留痕双写，保证所有审计行都能按原屋企 id 倒查。
        log.setHouseholdRefId(householdId);
        log.setActorUserId(userId);
        log.setActorName(actorName);
        log.setActionType(actionType);
        log.setSummary(summary);
        log.setLocationLabel(loc);
        activityLogMapper.insert(log);
    }

    /** 数量规范化：null/缺省 → 缺省值；越界 → 夹到 [1, 999]（见 {@code createItem} 口径说明）。 */
    private static int normalizeQuantity(Integer quantity) {
        if (quantity == null) {
            return DEFAULT_ITEM_QUANTITY;
        }
        return Math.max(DEFAULT_ITEM_QUANTITY, Math.min(quantity, MAX_ITEM_QUANTITY));
    }

    private static ItemDto toDto(ItemEntity it, Map<Long, String> memberNames) {
        return new ItemDto(
                String.valueOf(it.getId()),
                it.getHouseholdId(),
                String.valueOf(it.getCompartmentId()),
                it.getName(),
                it.getCategory(),
                it.getIcon(),
                it.getQuantity() == null ? 1 : it.getQuantity(),
                it.getExpireAt(),
                Boolean.TRUE.equals(it.getSeasonal()),
                it.getTakenByUserId() == null ? null : memberNames.getOrDefault(it.getTakenByUserId(), "家人"),
                memberNames.getOrDefault(it.getUpdatedBy(), "成员"),
                it.getVersion() == null ? 1 : it.getVersion()
        );
    }
}
