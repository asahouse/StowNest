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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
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
    /** 批量入库用的写事务模板：每行一个独立事务，单行失败只回滚该行，不拖垮整批。 */
    private final TransactionTemplate writeTxTemplate;
    private final MediaAssetDomainService mediaAssetDomainService;
    private final FurnitureVisibilityService furnitureVisibilityService;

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
            PlatformTransactionManager transactionManager,
            MediaAssetDomainService mediaAssetDomainService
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
                mediaAssetDomainService,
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
            @Autowired(required = false) MediaAssetDomainService mediaAssetDomainService,
            FurnitureVisibilityService furnitureVisibilityService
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
        this.furnitureVisibilityService = furnitureVisibilityService;
        if (transactionManager != null) {
            TransactionTemplate tpl = new TransactionTemplate(transactionManager);
            tpl.setReadOnly(true);
            tpl.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRED);
            this.readOnlyTxTemplate = tpl;
            TransactionTemplate writeTpl = new TransactionTemplate(transactionManager);
            writeTpl.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
            this.writeTxTemplate = writeTpl;
        } else {
            this.readOnlyTxTemplate = null;
            this.writeTxTemplate = null;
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

    /**
     * 批量入库的单行命令（P0-3 PKG-04）。
     *
     * <p>与 {@code CreateItemRequest} 的字段一一对应，但**不靠 Bean Validation 提前 400**：
     * 批量场景要求「部分失败要逐条可见」，所以字段合法性由 {@link #createItemsBatch} 逐行校验、
     * 逐行返回失败原因，一行写坏不影响其余行落库。
     */
    public record BatchRowCommand(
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
    }

    /** 批量入库的单行结果：成功带 itemId/批次号，失败带可读原因。 */
    public record BatchRowResult(
            int index,
            boolean success,
            String itemId,
            String name,
            String errorCode,
            String errorMessage
    ) {
    }

    /** 批量入库整批结果：批次号落库在每行 items.batch_id 上，GET /items 可回读。 */
    public record BatchResult(
            String batchId,
            int total,
            int succeeded,
            int failed,
            int snapshotVersion,
            String actorName,
            String summary,
            List<BatchRowResult> rows
    ) {
    }

    public record ItemEventAudience(boolean householdWide, Set<Long> fullUsers, Set<Long> neutralUsers) {
    }

    public List<ItemDto> listItems(Long householdId, String filter) {
        return listItems(householdId, filter, null);
    }

    public List<ItemDto> listItems(Long householdId, String filter, Long viewerUserId) {
        Set<Long> visibleCompIds = null;
        if (furnitureVisibilityService != null) {
            Set<Long> visibleFurIds = furnitureVisibilityService.resolveVisibleFurnitureIds(householdId, viewerUserId);
            if (visibleFurIds.isEmpty()) {
                return List.of();
            }
            List<CompartmentEntity> visibleComps = compartmentMapper.selectList(
                    new LambdaQueryWrapper<CompartmentEntity>()
                            .eq(CompartmentEntity::getHouseholdId, householdId)
                            .in(CompartmentEntity::getFurnitureId, visibleFurIds)
            );
            if (visibleComps == null || visibleComps.isEmpty()) {
                return List.of();
            }
            visibleCompIds = visibleComps.stream().map(CompartmentEntity::getId).collect(Collectors.toSet());
        }

        LambdaQueryWrapper<ItemEntity> qw = new LambdaQueryWrapper<ItemEntity>()
                .eq(ItemEntity::getHouseholdId, householdId);
        if (visibleCompIds != null) {
            qw.in(ItemEntity::getCompartmentId, visibleCompIds);
        }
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

    public ItemDto getItem(Long householdId, Long itemId, Long viewerUserId) {
        ItemEntity item = requireVisibleItem(householdId, itemId, viewerUserId);
        return toDto(item, loadMemberNames(householdId));
    }

    @Trace(operationName = "DomainHybridSearch")
    @Tag(key = "householdId", value = "arg[0]")
    public List<SearchHitDto> searchItems(Long householdId, String query) {
        return searchItems(householdId, query, null);
    }

    @Trace(operationName = "DomainHybridSearch")
    @Tag(key = "householdId", value = "arg[0]")
    public List<SearchHitDto> searchItems(Long householdId, String query, Long viewerUserId) {
        if (query == null || query.isBlank()) {
            return List.of();
        }
        String trimmed = query.trim();
        String vectorLiteral = resolveSearchVectorLiteral(householdId, trimmed);
        List<HybridSearchRow> rows = readOnlyTxTemplate != null
                ? readOnlyTxTemplate.execute(
                        status -> executeHybridSearch(householdId, trimmed, vectorLiteral, viewerUserId))
                : executeHybridSearch(householdId, trimmed, vectorLiteral, viewerUserId);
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

    private List<HybridSearchRow> executeHybridSearch(
            Long householdId, String query, String vectorLiteral, Long viewerUserId) {
        itemMapper.enableHnswIterativeScan();
        if (viewerUserId == null) {
            return itemMapper.hybridSearch(householdId, query, vectorLiteral, 20);
        }
        return itemMapper.hybridSearch(householdId, query, vectorLiteral, 20, viewerUserId);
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
        return createItem(householdId, userId, compartmentId, name, category, expireDays, expireAt, seasonal,
                photoObjectKey, iconKey, quantity, null);
    }

    /**
     * 入库新物品（含扫描结果字段与批量批次号落库）。
     *
     * <p>{@code batchId} 为批量入库批次号（P0-3 PKG-04，{@code items.batch_id}）：
     * 单件入库传 null 即为 NULL（历史行为不变）；批量入库的每一行共享同一个批次号，
     * {@code GET /items} 回读时随 {@code ItemDto.batchId} 一并返回。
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
            Integer quantity,
            String batchId
    ) {
        boolean seasonFlag = Boolean.TRUE.equals(seasonal);
        CompartmentEntity comp = requireVisibleCompartment(householdId, compartmentId, userId);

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
        item.setBatchId(batchId);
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

        recordLog(householdId, userId, actorName, "ADD", summary, locationLabel, comp.getFurnitureId());
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult updateItemPhoto(Long householdId, Long itemId, Long userId, String newPhotoObjectKey) {
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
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
        recordLog(householdId, userId, actorName, "UPDATE", summary, resolveLocationLabel(comp),
                comp != null ? comp.getFurnitureId() : null);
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
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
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
        recordLog(householdId, userId, actorName, "DELETE", summary, resolveLocationLabel(comp),
                comp != null ? comp.getFurnitureId() : null);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    /**
     * 编辑物品（兼容旧调用点：不传 iconKey/quantity/expireDays 时行为与历史版本一致）。
     */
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
        return updateItem(householdId, itemId, userId, name, category, expireAt, seasonal, compartmentId,
                expectedVersion, null, null, null);
    }

    /**
     * 编辑物品：名称 / 图标 / 数量 / 过期天数 / 归类 / 目标格（P0-3 PKG-04 功能面 1）。
     *
     * <p>口径（与 {@code PUT /items/{itemId}} 一一对应）：
     * <ul>
     *   <li>{@code name}/{@code category}：null 或空白 → 保留原值；非空 → trim 后落库；</li>
     *   <li>{@code expireDays}：非 null 时优先于 {@code expireAt}：{@code <= 0} 清空过期日，
     *       {@code > 0} 落 {@code today + days}；两者都为 null 时沿用旧语义（置空 expireAt）；</li>
     *   <li>{@code iconKey}：命中 {@link ItemIconKeys} 白名单才落库，非法/空白不改变现有图标；</li>
     *   <li>{@code quantity}：null 保留原值，非空防御性夹到 [{@value #DEFAULT_ITEM_QUANTITY}, {@value #MAX_ITEM_QUANTITY}]；</li>
     *   <li>{@code compartmentId}：null 保留原格，非空必须是同屋企的格；</li>
     *   <li>乐观锁：{@code expectedVersion} 与当前 version 不一致 → {@code CONFLICT}(409)。</li>
     * </ul>
     */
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
            Integer expectedVersion,
            String iconKey,
            Integer quantity,
            Integer expireDays
    ) {
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
        Long targetCompId = compartmentId != null ? compartmentId : item.getCompartmentId();
        CompartmentEntity comp = compartmentId != null
                ? requireVisibleCompartment(householdId, targetCompId, userId)
                : null;
        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        if (expectedVersion != null && !expectedVersion.equals(currentVer)) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }
        if (comp == null) {
            comp = compartmentMapper.selectById(targetCompId);
            if (comp == null || !householdId.equals(comp.getHouseholdId())) {
                throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
            }
        }

        String nextName = (name != null && !name.isBlank()) ? name.trim() : item.getName();
        String nextCategory = (category != null && !category.isBlank()) ? category.trim() : item.getCategory();
        boolean nextSeasonal = seasonal != null ? seasonal : Boolean.TRUE.equals(item.getSeasonal());
        LocalDate nextExpireAt = resolveEditedExpireAt(expireDays, expireAt);
        String whitelistedIcon = ItemIconKeys.normalize(iconKey);
        String nextIcon = whitelistedIcon != null ? whitelistedIcon : item.getIcon();
        int nextQuantity = quantity != null
                ? normalizeQuantity(quantity)
                : (item.getQuantity() == null ? DEFAULT_ITEM_QUANTITY : item.getQuantity());
        boolean textChanged = !Objects.equals(nextName, item.getName()) || !Objects.equals(nextCategory, item.getCategory());
        Instant now = Instant.now();

        LambdaUpdateWrapper<ItemEntity> uw = new LambdaUpdateWrapper<ItemEntity>()
                .eq(ItemEntity::getId, itemId)
                .eq(ItemEntity::getHouseholdId, householdId)
                .eq(ItemEntity::getVersion, currentVer)
                .set(ItemEntity::getName, nextName)
                .set(ItemEntity::getCategory, nextCategory)
                .set(ItemEntity::getCompartmentId, targetCompId)
                .set(ItemEntity::getExpireAt, nextExpireAt)
                .set(ItemEntity::getIcon, nextIcon)
                .set(ItemEntity::getQuantity, nextQuantity)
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
        item.setExpireAt(nextExpireAt);
        item.setIcon(nextIcon);
        item.setQuantity(nextQuantity);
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
        recordLog(householdId, userId, actorName, "UPDATE", summary, resolveLocationLabel(comp), comp.getFurnitureId());
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    /** 编辑时的过期日口径：{@code expireDays} 优先（<=0 清空），否则用 {@code expireAt}（null 即清空）。 */
    private static LocalDate resolveEditedExpireAt(Integer expireDays, LocalDate expireAt) {
        if (expireDays != null) {
            return expireDays > 0 ? LocalDate.now().plusDays(expireDays) : null;
        }
        return expireAt;
    }

    /**
     * 跨格移动物品（P0-3 PKG-04 功能面 2）：目标格可以是另一家具、另一房间，只要同屋企即可。
     *
     * <p>移动后原格不再持有该物品（改的是同一行 {@code items.compartment_id}），因此刷新/重开一致；
     * 目标格与当前格相同视为幂等成功（不报错、不 500）。
     */
    @Transactional
    public MutationResult moveItem(
            Long householdId,
            Long itemId,
            Long userId,
            Long targetCompartmentId,
            Integer expectedVersion
    ) {
        if (targetCompartmentId == null) {
            throw new BizException(ErrorCode.BAD_REQUEST, "目标储物格不能为空");
        }
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
        CompartmentEntity target = requireVisibleCompartment(householdId, targetCompartmentId, userId);
        int currentVer = item.getVersion() == null ? 1 : item.getVersion();
        if (expectedVersion != null && !expectedVersion.equals(currentVer)) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        CompartmentEntity from = compartmentMapper.selectById(item.getCompartmentId());
        Instant now = Instant.now();
        int updated = itemMapper.update(
                null,
                new LambdaUpdateWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
                        .eq(ItemEntity::getVersion, currentVer)
                        .set(ItemEntity::getCompartmentId, targetCompartmentId)
                        .set(ItemEntity::getUpdatedBy, userId)
                        .set(ItemEntity::getUpdatedAt, now)
                        .set(ItemEntity::getVersion, currentVer + 1)
        );
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

        item.setCompartmentId(targetCompartmentId);
        item.setUpdatedBy(userId);
        item.setUpdatedAt(now);
        item.setVersion(currentVer + 1);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        String fromLabel = resolveLocationLabel(from);
        String toLabel = resolveLocationLabel(target);
        FurnitureEntity fromFur = from != null ? furnitureMapper.selectById(from.getFurnitureId()) : null;
        FurnitureEntity toFur = furnitureMapper.selectById(target.getFurnitureId());
        boolean fromRestricted = FurnitureVisibilityService.isRestricted(fromFur);
        boolean toRestricted = FurnitureVisibilityService.isRestricted(toFur);
        Long logFurnitureId = toFur != null ? toFur.getId() : target.getFurnitureId();
        String summary;
        if (fromRestricted && !toRestricted) {
            // 源柜受限、目标柜共享时挂到源受限柜，避免向无权成员暴露源柜名称
            logFurnitureId = fromFur.getId();
            summary = "把「" + item.getName() + "」从 " + fromLabel + " 移到 " + toLabel;
        } else if (fromRestricted && toRestricted && fromFur != null && toFur != null
                && !Objects.equals(fromFur.getId(), toFur.getId())) {
            summary = "把「" + item.getName() + "」从 其他位置 移到 " + toLabel;
        } else {
            summary = "把「" + item.getName() + "」从 " + fromLabel + " 移到 " + toLabel;
        }
        recordLog(householdId, userId, actorName, "MOVE", summary, toLabel, logFurnitureId);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    /** 批量入库单次上限（与 {@code BatchCreateRequest} 的 {@code @Size} 同源）。 */
    public static final int MAX_BATCH_ROWS = 50;

    /** 物品名称长度上限（与 {@code items.name VARCHAR(128)} 同源）。 */
    private static final int MAX_ITEM_NAME_LENGTH = 128;

    /** 分类长度上限（与 {@code items.category VARCHAR(32)} 同源）。 */
    private static final int MAX_ITEM_CATEGORY_LENGTH = 32;

    /**
     * 批量入库（P0-3 PKG-04 功能面 4）：一次提交多件，**部分失败逐条可见**。
     *
     * <p>关键设计：每行一个独立事务（{@link #writeTxTemplate}，{@code PROPAGATION_REQUIRES_NEW}），
     * 一行失败只回滚这一行，其余行照常落库；返回的 {@link BatchRowResult} 里第 index 行带
     * {@code success/errorCode/errorMessage}，端侧据此逐条显示成败与原因。
     *
     * <p>批次号 {@code batchId} 落库在每行 {@code items.batch_id}（V8），并随 {@code GET /items} 回读。
     * 整批没有一行成功时不写审计、不 bump 快照版本（避免空噪声），但批次号仍返回给端侧便于对账。
     */
    public BatchResult createItemsBatch(Long householdId, Long userId, List<BatchRowCommand> rows) {
        if (rows == null || rows.isEmpty()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "批量入库至少需要一行");
        }
        if (rows.size() > MAX_BATCH_ROWS) {
            throw new BizException(ErrorCode.BAD_REQUEST, "批量入库单次最多 " + MAX_BATCH_ROWS + " 行");
        }
        String batchId = newBatchId();
        List<BatchRowResult> results = new java.util.ArrayList<>(rows.size());
        Set<Long> succeededCompartmentIds = new LinkedHashSet<>();
        int succeeded = 0;
        for (int i = 0; i < rows.size(); i++) {
            BatchRowCommand row = rows.get(i);
            String rowName = row.name() == null ? "" : row.name().trim();
            String invalid = validateBatchRow(row, rowName);
            if (invalid != null) {
                results.add(new BatchRowResult(i, false, null, rowName,
                        ErrorCode.BAD_REQUEST.name(), invalid));
                continue;
            }
            try {
                MutationResult res = runInOwnTransaction(() -> createItem(
                        householdId,
                        userId,
                        row.compartmentId(),
                        rowName,
                        row.category(),
                        row.expireDays(),
                        row.expireAt(),
                        row.seasonal(),
                        row.photoObjectKey(),
                        row.iconKey(),
                        row.quantity(),
                        batchId
                ));
                succeeded++;
                succeededCompartmentIds.add(row.compartmentId());
                results.add(new BatchRowResult(i, true, res.item().id(), rowName, null, null));
            } catch (Exception ex) {
                String code = ex instanceof BizException biz ? biz.getErrorCode().name() : ErrorCode.INTERNAL_ERROR.name();
                String message = ex.getMessage() == null ? "入库失败" : ex.getMessage();
                results.add(new BatchRowResult(i, false, null, rowName, code, message));
                log.warn("Batch item ingest failed household={} batch={} row={}: {}",
                        householdId, batchId, i, message);
            }
        }

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        int nextVer;
        if (succeeded > 0) {
            String summary = "批量入库 " + succeeded + " 件（批次 " + batchId + "）";
            Long batchLogFurId = resolveBatchLogFurnitureId(householdId, succeededCompartmentIds);
            recordLog(householdId, userId, actorName, "BATCH_ADD", summary, "批量入库", batchLogFurId);
            nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        } else {
            nextVer = 0;
        }
        String summary = "批量入库 " + succeeded + " 成功 / " + (rows.size() - succeeded) + " 失败（批次 " + batchId + "）";
        return new BatchResult(batchId, rows.size(), succeeded, rows.size() - succeeded,
                nextVer, actorName, summary, results);
    }

    /** 逐行可读校验：返回 null 表示可入库；否则返回给端侧显示的失败原因。 */
    private static String validateBatchRow(BatchRowCommand row, String trimmedName) {
        if (row.compartmentId() == null) {
            return "目标储物格不能为空";
        }
        if (trimmedName.isEmpty()) {
            return "物品名称不能为空";
        }
        if (trimmedName.length() > MAX_ITEM_NAME_LENGTH) {
            return "物品名称超出 " + MAX_ITEM_NAME_LENGTH + " 字上限";
        }
        if (row.category() != null && row.category().trim().length() > MAX_ITEM_CATEGORY_LENGTH) {
            return "分类超出 " + MAX_ITEM_CATEGORY_LENGTH + " 字上限";
        }
        if (row.quantity() != null && (row.quantity() < DEFAULT_ITEM_QUANTITY || row.quantity() > MAX_ITEM_QUANTITY)) {
            return "数量需为 " + DEFAULT_ITEM_QUANTITY + "~" + MAX_ITEM_QUANTITY + " 的正整数";
        }
        return null;
    }

    /** 在独立事务里执行一行；无事务管理器（纯单测）时直接执行，语义由调用方断言。 */
    private MutationResult runInOwnTransaction(java.util.function.Supplier<MutationResult> action) {
        if (writeTxTemplate == null) {
            return action.get();
        }
        return writeTxTemplate.execute(status -> action.get());
    }

    /** 批次号：PB-yyyyMMdd-HHmmss-<6 位随机大写十六进制>（跨行唯一、人可读、可回读对照）。 */
    private static String newBatchId() {
        String stamp = java.time.format.DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")
                .format(java.time.LocalDateTime.now());
        String tail = java.util.UUID.randomUUID().toString().replace("-", "")
                .substring(0, 6).toUpperCase();
        return "PB-" + stamp + "-" + tail;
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
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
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
        recordLog(householdId, userId, actorName, "TAKE", summary, resolveLocationLabel(comp),
                comp != null ? comp.getFurnitureId() : null);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult returnItem(Long householdId, Long itemId, Long userId) {
        return returnItem(householdId, itemId, userId, null);
    }

    @Transactional
    public MutationResult returnItem(Long householdId, Long itemId, Long userId, Integer expectedVersion) {
        ItemEntity item = requireVisibleItem(householdId, itemId, userId);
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
        recordLog(householdId, userId, actorName, "RETURN", summary, resolveLocationLabel(comp),
                comp != null ? comp.getFurnitureId() : null);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    public Long findItemFurnitureId(Long householdId, Long itemId) {
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null || !householdId.equals(item.getHouseholdId())) {
            return null;
        }
        return findCompartmentFurnitureId(householdId, item.getCompartmentId());
    }

    public Long findCompartmentFurnitureId(Long householdId, Long compartmentId) {
        if (compartmentId == null) {
            return null;
        }
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            return null;
        }
        return comp.getFurnitureId();
    }

    public ItemEventAudience resolveSingleFurnitureAudience(Long householdId, Long furnitureId) {
        if (furnitureId == null || furnitureVisibilityService == null) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        FurnitureEntity fur = furnitureMapper.selectById(furnitureId);
        if (fur == null || !householdId.equals(fur.getHouseholdId())
                || !FurnitureVisibilityService.isRestricted(fur)) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        Set<Long> visibleUsers = furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fur);
        return new ItemEventAudience(false, visibleUsers, Set.of());
    }

    public ItemEventAudience resolveTransitionAudience(Long householdId, Long fromFurnitureId, Long toFurnitureId) {
        if (furnitureVisibilityService == null) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        if (Objects.equals(fromFurnitureId, toFurnitureId)) {
            return resolveSingleFurnitureAudience(householdId, toFurnitureId);
        }
        FurnitureEntity fromFur = fromFurnitureId != null ? furnitureMapper.selectById(fromFurnitureId) : null;
        FurnitureEntity toFur = toFurnitureId != null ? furnitureMapper.selectById(toFurnitureId) : null;
        boolean fromRestricted = FurnitureVisibilityService.isRestricted(fromFur);
        boolean toRestricted = FurnitureVisibilityService.isRestricted(toFur);
        if (!fromRestricted && !toRestricted) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        Set<Long> visibleFrom = fromFur != null
                ? furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fromFur)
                : Set.of();
        Set<Long> visibleTo = toFur != null
                ? furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, toFur)
                : Set.of();
        Set<Long> fullUsers = new LinkedHashSet<>(visibleFrom);
        fullUsers.retainAll(visibleTo);
        Set<Long> neutralUsers = new LinkedHashSet<>(visibleFrom);
        neutralUsers.addAll(visibleTo);
        neutralUsers.removeAll(fullUsers);
        return new ItemEventAudience(false, Set.copyOf(fullUsers), Set.copyOf(neutralUsers));
    }

    public ItemEventAudience resolveBatchAudience(Long householdId, List<Long> succeededCompartmentIds) {
        if (furnitureVisibilityService == null || succeededCompartmentIds == null || succeededCompartmentIds.isEmpty()) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        Set<Long> furIds = new LinkedHashSet<>();
        for (Long compId : succeededCompartmentIds) {
            Long furId = findCompartmentFurnitureId(householdId, compId);
            if (furId != null) {
                furIds.add(furId);
            }
        }
        if (furIds.isEmpty()) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        List<FurnitureEntity> furnitures = furIds.stream()
                .map(furnitureMapper::selectById)
                .filter(Objects::nonNull)
                .toList();
        boolean anyRestricted = furnitures.stream().anyMatch(FurnitureVisibilityService::isRestricted);
        if (!anyRestricted) {
            return new ItemEventAudience(true, Set.of(), Set.of());
        }
        Set<Long> union = new LinkedHashSet<>();
        Set<Long> intersection = null;
        for (FurnitureEntity fur : furnitures) {
            Set<Long> visible = furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fur);
            union.addAll(visible);
            if (intersection == null) {
                intersection = new LinkedHashSet<>(visible);
            } else {
                intersection.retainAll(visible);
            }
        }
        Set<Long> fullUsers = intersection != null ? intersection : Set.of();
        Set<Long> neutralUsers = new LinkedHashSet<>(union);
        neutralUsers.removeAll(fullUsers);
        return new ItemEventAudience(false, Set.copyOf(fullUsers), Set.copyOf(neutralUsers));
    }

    private Long resolveBatchLogFurnitureId(Long householdId, Set<Long> succeededCompartmentIds) {
        Set<Long> furIds = new LinkedHashSet<>();
        for (Long compId : succeededCompartmentIds) {
            Long furId = findCompartmentFurnitureId(householdId, compId);
            if (furId != null) {
                furIds.add(furId);
            }
        }
        if (furIds.size() == 1) {
            Long onlyFurId = furIds.iterator().next();
            FurnitureEntity fur = furnitureMapper.selectById(onlyFurId);
            if (FurnitureVisibilityService.isRestricted(fur)) {
                return onlyFurId;
            }
        }
        return null;
    }

    private ItemEntity requireVisibleItem(Long householdId, Long itemId, Long viewerUserId) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        if (furnitureVisibilityService != null) {
            CompartmentEntity comp = compartmentMapper.selectById(item.getCompartmentId());
            if (comp == null || !householdId.equals(comp.getHouseholdId())) {
                throw new BizException(ErrorCode.FORBIDDEN, "无权访问该受限家具物品");
            }
            furnitureVisibilityService.requireVisibleFurniture(householdId, comp.getFurnitureId(), viewerUserId);
        }
        return item;
    }

    private CompartmentEntity requireVisibleCompartment(Long householdId, Long compartmentId, Long viewerUserId) {
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
        }
        if (furnitureVisibilityService != null) {
            furnitureVisibilityService.requireVisibleFurniture(householdId, comp.getFurnitureId(), viewerUserId);
        }
        return comp;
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

    private void recordLog(
            Long householdId,
            Long userId,
            String actorName,
            String actionType,
            String summary,
            String loc,
            Long furnitureId
    ) {
        ActivityLogEntity log = new ActivityLogEntity();
        log.setHouseholdId(householdId);
        // V7：审计留痕双写，保证所有审计行都能按原屋企 id 倒查。
        log.setHouseholdRefId(householdId);
        log.setFurnitureId(furnitureId);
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
                it.getVersion() == null ? 1 : it.getVersion(),
                it.getBatchId()
        );
    }
}
