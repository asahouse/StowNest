package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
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
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import org.apache.skywalking.apm.toolkit.trace.Tag;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
public class ItemDomainService {

    private final ItemMapper itemMapper;
    private final CompartmentMapper compartmentMapper;
    private final FurnitureMapper furnitureMapper;
    private final RoomMapper roomMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final ActivityLogMapper activityLogMapper;
    private final SpaceDomainService spaceDomainService;
    private final EmbeddingPort embeddingPort;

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
        this.itemMapper = itemMapper;
        this.compartmentMapper = compartmentMapper;
        this.furnitureMapper = furnitureMapper;
        this.roomMapper = roomMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.activityLogMapper = activityLogMapper;
        this.spaceDomainService = spaceDomainService;
        this.embeddingPort = embeddingPort;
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
        var emb = embeddingPort.embedText(householdId, query);
        String vectorLiteral = toPgVectorLiteral(emb.vector());
        List<ItemEntity> hits = itemMapper.hybridSearch(householdId, query.trim(), vectorLiteral, 20);
        if (hits.isEmpty()) {
            return List.of();
        }
        Map<Long, CompartmentEntity> compMap = compartmentMapper.selectList(
                new LambdaQueryWrapper<CompartmentEntity>().eq(CompartmentEntity::getHouseholdId, householdId)
        ).stream().collect(Collectors.toMap(CompartmentEntity::getId, c -> c));
        Map<Long, FurnitureEntity> furMap = furnitureMapper.selectList(
                new LambdaQueryWrapper<FurnitureEntity>().eq(FurnitureEntity::getHouseholdId, householdId)
        ).stream().collect(Collectors.toMap(FurnitureEntity::getId, f -> f));
        Map<Long, RoomEntity> roomMap = roomMapper.selectList(
                new LambdaQueryWrapper<RoomEntity>().eq(RoomEntity::getHouseholdId, householdId)
        ).stream().collect(Collectors.toMap(RoomEntity::getId, r -> r));

        return hits.stream().map(it -> {
            CompartmentEntity comp = compMap.get(it.getCompartmentId());
            FurnitureEntity fur = comp != null ? furMap.get(comp.getFurnitureId()) : null;
            RoomEntity room = fur != null ? roomMap.get(fur.getRoomId()) : null;
            return new SearchHitDto(
                    String.valueOf(it.getId()),
                    String.valueOf(it.getCompartmentId()),
                    it.getName(),
                    it.getCategory(),
                    it.getExpireAt(),
                    Boolean.TRUE.equals(it.getSeasonal()),
                    room != null ? room.getName() : "",
                    fur != null ? fur.getShortName() : ""
            );
        }).toList();
    }

    @Transactional
    public MutationResult createItem(
            Long householdId,
            Long userId,
            Long compartmentId,
            String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            boolean seasonal
    ) {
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
        item.setCategory(category != null && !category.isBlank() ? category.trim() : (seasonal ? "换季" : "日用"));
        item.setIcon(resolvedExpireAt != null ? "sparkles" : "package");
        item.setQuantity(1);
        item.setExpireAt(resolvedExpireAt);
        item.setSeasonal(seasonal);
        item.setUpdatedBy(userId);
        item.setVersion(1);
        itemMapper.insert(item);

        var emb = embeddingPort.embedText(householdId, item.getName() + " " + item.getCategory());
        itemMapper.updateEmbedding(item.getId(), householdId, toPgVectorLiteral(emb.vector()));

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        String locationLabel = resolveLocationLabel(comp);
        String summary = "AI 拍照入库了「" + item.getName() + "」";

        recordLog(householdId, userId, actorName, "ADD", summary, locationLabel);
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(item, memberNames), nextVer, actorName, summary);
    }

    @Transactional
    public MutationResult takeItem(Long householdId, Long itemId, Long userId) {
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        item.setTakenByUserId(userId);
        item.setTakenAt(Instant.now());
        item.setUpdatedBy(userId);
        int updated = itemMapper.updateById(item);
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "物品状态已被家人更新，请刷新后重试");
        }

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
        ItemEntity item = requireHouseholdItem(householdId, itemId);
        item.setTakenByUserId(null);
        item.setTakenAt(null);
        item.setUpdatedBy(userId);
        // 显式置空 taken_by_user_id（MyBatis-Plus 默认忽略 null 更新）
        itemMapper.update(
                null,
                new com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper<ItemEntity>()
                        .eq(ItemEntity::getId, itemId)
                        .eq(ItemEntity::getHouseholdId, householdId)
                        .set(ItemEntity::getTakenByUserId, null)
                        .set(ItemEntity::getTakenAt, null)
                        .set(ItemEntity::getUpdatedBy, userId)
                        .set(ItemEntity::getVersion, (item.getVersion() == null ? 1 : item.getVersion()) + 1)
        );
        ItemEntity refreshed = requireHouseholdItem(householdId, itemId);

        Map<Long, String> memberNames = loadMemberNames(householdId);
        String actorName = memberNames.getOrDefault(userId, "我");
        CompartmentEntity comp = compartmentMapper.selectById(refreshed.getCompartmentId());
        String summary = "放回了「" + refreshed.getName() + "」";
        recordLog(householdId, userId, actorName, "RETURN", summary, resolveLocationLabel(comp));
        int nextVer = spaceDomainService.bumpSnapshotVersion(householdId);
        return new MutationResult(toDto(refreshed, memberNames), nextVer, actorName, summary);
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
        log.setActorUserId(userId);
        log.setActorName(actorName);
        log.setActionType(actionType);
        log.setSummary(summary);
        log.setLocationLabel(loc);
        activityLogMapper.insert(log);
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

    private static String toPgVectorLiteral(float[] vec) {
        if (vec == null || vec.length == 0) return null;
        StringBuilder sb = new StringBuilder(vec.length * 8);
        sb.append('[');
        for (int i = 0; i < vec.length; i++) {
            if (i > 0) sb.append(',');
            sb.append(vec[i]);
        }
        sb.append(']');
        return sb.toString();
    }
}
