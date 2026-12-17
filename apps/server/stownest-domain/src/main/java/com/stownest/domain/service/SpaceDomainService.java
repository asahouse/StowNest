package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.ActivityLogDto;
import com.stownest.domain.dto.SpaceDtos.CompartmentDto;
import com.stownest.domain.dto.SpaceDtos.FurnitureDto;
import com.stownest.domain.dto.SpaceDtos.FurnitureSharesDto;
import com.stownest.domain.dto.SpaceDtos.HouseholdSnapshotDto;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.dto.SpaceDtos.MemberDto;
import com.stownest.domain.dto.SpaceDtos.RoomDto;
import com.stownest.domain.dto.SpaceDtos.RoomSizeDto;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.FurnitureSharedMemberEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.FurnitureSharedMemberMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import org.apache.skywalking.apm.toolkit.trace.Tag;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class SpaceDomainService {

    private static final TypeReference<List<Double>> DOUBLE_LIST_TYPE = new TypeReference<>() {};

    /** 空间布局来源枚举（SpaceBuilder Phase B-1 / Q10，落库列 rooms.layout_source、furnitures.layout_source）。 */
    public static final String LAYOUT_SOURCE_MANUAL = "MANUAL";
    public static final String LAYOUT_SOURCE_ESTIMATED = "ESTIMATED";
    public static final String LAYOUT_SOURCE_SCANNED = "SCANNED";
    public static final Set<String> ALLOWED_LAYOUT_SOURCES =
            Set.of(LAYOUT_SOURCE_MANUAL, LAYOUT_SOURCE_ESTIMATED, LAYOUT_SOURCE_SCANNED);

    private final JsonMapper jsonMapper = JsonMapper.builder().build();
    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final UserMapper userMapper;
    private final RoomMapper roomMapper;
    private final FurnitureMapper furnitureMapper;
    private final CompartmentMapper compartmentMapper;
    private final ItemMapper itemMapper;
    private final ActivityLogMapper activityLogMapper;
    private final FurnitureSharedMemberMapper furnitureSharedMemberMapper;
    private final FurnitureVisibilityService furnitureVisibilityService;

    public SpaceDomainService(
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            UserMapper userMapper,
            RoomMapper roomMapper,
            FurnitureMapper furnitureMapper,
            CompartmentMapper compartmentMapper,
            ItemMapper itemMapper,
            ActivityLogMapper activityLogMapper
    ) {
        this(
                householdMapper,
                householdMemberMapper,
                userMapper,
                roomMapper,
                furnitureMapper,
                compartmentMapper,
                itemMapper,
                activityLogMapper,
                null,
                null
        );
    }

    @Autowired
    public SpaceDomainService(
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            UserMapper userMapper,
            RoomMapper roomMapper,
            FurnitureMapper furnitureMapper,
            CompartmentMapper compartmentMapper,
            ItemMapper itemMapper,
            ActivityLogMapper activityLogMapper,
            FurnitureSharedMemberMapper furnitureSharedMemberMapper,
            FurnitureVisibilityService furnitureVisibilityService
    ) {
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.userMapper = userMapper;
        this.roomMapper = roomMapper;
        this.furnitureMapper = furnitureMapper;
        this.compartmentMapper = compartmentMapper;
        this.itemMapper = itemMapper;
        this.activityLogMapper = activityLogMapper;
        this.furnitureSharedMemberMapper = furnitureSharedMemberMapper;
        this.furnitureVisibilityService = furnitureVisibilityService;
    }

    @Trace(operationName = "LoadHouseholdSnapshot")
    @Tag(key = "householdId", value = "arg[0]")
    public HouseholdSnapshotDto getSnapshot(Long householdId, HouseholdRole viewerRole) {
        return getSnapshot(householdId, null, viewerRole);
    }

    @Trace(operationName = "LoadHouseholdSnapshot")
    @Tag(key = "householdId", value = "arg[0]")
    public HouseholdSnapshotDto getSnapshot(Long householdId, Long viewerUserId, HouseholdRole viewerRole) {
        HouseholdEntity hh = householdMapper.selectById(householdId);
        if (hh == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }

        List<HouseholdMemberEntity> memberEntities = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
                        .orderByAsc(HouseholdMemberEntity::getId)
        );
        List<Long> userIds = memberEntities.stream().map(HouseholdMemberEntity::getUserId).distinct().toList();
        Map<Long, UserEntity> userMap = userIds.isEmpty()
                ? Map.of()
                : userMapper.selectByIds(userIds).stream()
                .collect(Collectors.toMap(UserEntity::getId, Function.identity()));

        List<MemberDto> members = memberEntities.stream().map(m -> {
            UserEntity u = userMap.get(m.getUserId());
            String name = m.getDisplayName();
            String initials = name != null && !name.isBlank() ? name.substring(0, 1) : "家";
            return new MemberDto(
                    m.getUserId(),
                    name,
                    initials,
                    u != null ? u.getAvatarBg() : "#D46B43",
                    HouseholdRole.valueOf(m.getRole())
            );
        }).toList();
        List<Long> allMemberIds = members.stream().map(MemberDto::userId).toList();

        List<RoomEntity> roomEntities = roomMapper.selectList(
                new LambdaQueryWrapper<RoomEntity>()
                        .eq(RoomEntity::getHouseholdId, householdId)
                        .orderByAsc(RoomEntity::getSortOrder, RoomEntity::getId)
        );
        List<FurnitureEntity> furEntities = furnitureMapper.selectList(
                new LambdaQueryWrapper<FurnitureEntity>()
                        .eq(FurnitureEntity::getHouseholdId, householdId)
                        .orderByAsc(FurnitureEntity::getId)
        );
        List<CompartmentEntity> compEntities = compartmentMapper.selectList(
                new LambdaQueryWrapper<CompartmentEntity>()
                        .eq(CompartmentEntity::getHouseholdId, householdId)
                        .orderByAsc(CompartmentEntity::getSortOrder, CompartmentEntity::getId)
        );

        Map<Long, List<Long>> sharedByFur = Map.of();
        if (furnitureSharedMemberMapper != null) {
            List<FurnitureSharedMemberEntity> sharedRows = furnitureSharedMemberMapper.findByHouseholdId(householdId);
            if (sharedRows != null && !sharedRows.isEmpty()) {
                sharedByFur = sharedRows.stream().collect(Collectors.groupingBy(
                        FurnitureSharedMemberEntity::getFurnitureId,
                        Collectors.mapping(FurnitureSharedMemberEntity::getUserId, Collectors.toList())
                ));
            }
        }

        List<FurnitureEntity> visibleFurnitures = furnitureVisibilityService != null
                ? furnitureVisibilityService.filterVisibleFurnitures(householdId, viewerUserId, furEntities, sharedByFur)
                : furEntities.stream()
                        .filter(f -> !FurnitureVisibilityService.isRestricted(f))
                        .toList();
        Set<Long> visibleFurIds = visibleFurnitures.stream()
                .map(FurnitureEntity::getId)
                .collect(Collectors.toSet());

        List<CompartmentEntity> visibleComps = compEntities.stream()
                .filter(c -> visibleFurIds.contains(c.getFurnitureId()))
                .toList();
        Set<Long> visibleCompIds = visibleComps.stream()
                .map(CompartmentEntity::getId)
                .collect(Collectors.toSet());

        Map<Long, List<CompartmentDto>> compByFur = visibleComps.stream()
                .collect(Collectors.groupingBy(
                        CompartmentEntity::getFurnitureId,
                        Collectors.mapping(c -> new CompartmentDto(
                                String.valueOf(c.getId()),
                                String.valueOf(c.getFurnitureId()),
                                c.getParentId() != null ? String.valueOf(c.getParentId()) : null,
                                c.getName(),
                                c.getKind(),
                                parseVec3(c.getLocalOffsetJson(), List.of(0.0, 0.0, 0.02)),
                                parseVec3(c.getSizeJson(), List.of(1.0, 0.36, 0.56)),
                                parseVec3(c.getSlideDirJson(), List.of(0.0, 0.0, 0.42))
                        ), Collectors.toList())
                ));

        final Map<Long, List<Long>> finalSharedByFur = sharedByFur;
        Map<Long, List<FurnitureDto>> furByRoom = visibleFurnitures.stream()
                .collect(Collectors.groupingBy(
                        FurnitureEntity::getRoomId,
                        Collectors.mapping(f -> {
                            String visibility = FurnitureVisibilityService.normalizeVisibility(f.getVisibility());
                            List<Long> sharedIds = FurnitureVisibilityService.VISIBILITY_RESTRICTED.equals(visibility)
                                    ? finalSharedByFur.getOrDefault(f.getId(), List.of())
                                    : allMemberIds;
                            return new FurnitureDto(
                                    String.valueOf(f.getId()),
                                    String.valueOf(f.getRoomId()),
                                    f.getName(),
                                    f.getShortName(),
                                    f.getSubtitle() == null ? "" : f.getSubtitle(),
                                    f.getTemplateType(),
                                    parseVec3(f.getPosJson(), List.of(0.0, 0.65, -1.5)),
                                    parseVec3(f.getSizeJson(), List.of(1.4, 1.3, 0.7)),
                                    f.getRotationY() == null ? 0 : f.getRotationY(),
                                    compByFur.getOrDefault(f.getId(), List.of()),
                                    sharedIds,
                                    readLayoutSource(f.getLayoutSource()),
                                    visibility
                            );
                        }, Collectors.toList())
                ));

        List<RoomDto> rooms = roomEntities.stream().map(r -> new RoomDto(
                String.valueOf(r.getId()),
                r.getName(),
                r.getAreaSqm(),
                r.getSortOrder(),
                new RoomSizeDto(r.getWidthM(), r.getDepthM()),
                furByRoom.getOrDefault(r.getId(), List.of()),
                readLayoutSource(r.getLayoutSource())
        )).toList();

        List<ItemEntity> itemEntities = visibleCompIds.isEmpty()
                ? List.of()
                : itemMapper.selectList(
                        new LambdaQueryWrapper<ItemEntity>()
                                .eq(ItemEntity::getHouseholdId, householdId)
                                .in(ItemEntity::getCompartmentId, visibleCompIds)
                                .orderByDesc(ItemEntity::getId)
                );
        Map<Long, String> memberNames = members.stream()
                .collect(Collectors.toMap(MemberDto::userId, MemberDto::name, (a, b) -> a));

        List<ItemDto> items = itemEntities.stream().map(it -> new ItemDto(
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
        )).toList();

        List<ActivityLogEntity> logEntities = furnitureVisibilityService != null
                ? activityLogMapper.selectVisibleRecentLogs(
                        householdId, viewerUserId, HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE, 30)
                : activityLogMapper.selectList(
                        new LambdaQueryWrapper<ActivityLogEntity>()
                                .isNotNull(ActivityLogEntity::getHouseholdId)
                                .eq(ActivityLogEntity::getHouseholdId, householdId)
                                .ne(ActivityLogEntity::getActionType, HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE)
                                .orderByDesc(ActivityLogEntity::getCreatedAt)
                                .last("LIMIT 30")
                );
        List<ActivityLogDto> logs = logEntities.stream().map(l -> new ActivityLogDto(
                String.valueOf(l.getId()),
                formatRelativeTime(l.getCreatedAt()),
                l.getActorName(),
                l.getSummary(),
                l.getLocationLabel(),
                l.getCreatedAt()
        )).toList();

        return new HouseholdSnapshotDto(
                hh.getId(),
                hh.getName(),
                viewerRole,
                hh.getSnapshotVersion() == null ? 1 : hh.getSnapshotVersion(),
                members,
                rooms,
                items,
                logs
        );
    }

    public record RoomCreationResult(RoomEntity room, int snapshotVersion) {
    }

    public record FurnitureCreationResult(FurnitureEntity furniture, int snapshotVersion) {
    }

    public record FurnitureSharesUpdateResult(FurnitureSharesDto shares, Set<Long> affectedUserIds) {
    }

    public record FurnitureAudience(boolean restricted, Set<Long> visibleUserIds) {
    }

    /** 一期空间编辑器可接受的旋转角（绕 Y 轴 90° 步进）。 */
    private static final Set<Integer> ALLOWED_ROTATIONS = Set.of(0, 90, 180, 270);
    /** 单个尺寸/坐标分量的合理上限（米），挡住明显异常但又允许大件家具。 */
    private static final double MAX_DIMENSION_M = 12.0;

    public CompartmentEntity requireHouseholdCompartment(Long householdId, Long compartmentId) {
        Long viewerUserId = HouseholdContext.current()
                .filter(s -> householdId.equals(s.householdId()))
                .map(HouseholdContext.Snapshot::userId)
                .orElse(null);
        return requireVisibleCompartment(householdId, compartmentId, viewerUserId);
    }

    public CompartmentEntity requireVisibleCompartment(Long householdId, Long compartmentId, Long viewerUserId) {
        CompartmentEntity comp = requireHouseholdCompartmentOnly(householdId, compartmentId);
        if (furnitureVisibilityService != null) {
            furnitureVisibilityService.requireVisibleFurniture(householdId, comp.getFurnitureId(), viewerUserId);
        }
        return comp;
    }

    private CompartmentEntity requireHouseholdCompartmentOnly(Long householdId, Long compartmentId) {
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
        }
        return comp;
    }

    @Transactional
    public RoomEntity createRoom(Long householdId, String name, BigDecimal widthM, BigDecimal depthM, String layoutSource) {
        return createRoomWithVersion(householdId, name, widthM, depthM, layoutSource).room();
    }

    @Transactional
    public RoomCreationResult createRoomWithVersion(
            Long householdId, String name, BigDecimal widthM, BigDecimal depthM, String layoutSource) {
        // 先校验来源枚举：非法值 400 且不落库（缺省/未传按手工写入 MANUAL）。
        String targetLayoutSource = resolveLayoutSource(layoutSource);
        Long count = roomMapper.selectCount(
                new LambdaQueryWrapper<RoomEntity>().eq(RoomEntity::getHouseholdId, householdId)
        );
        RoomEntity room = new RoomEntity();
        room.setHouseholdId(householdId);
        room.setCode("room_" + System.currentTimeMillis());
        room.setName(name.trim());
        BigDecimal w = widthM != null ? widthM : new BigDecimal("5.00");
        BigDecimal d = depthM != null ? depthM : new BigDecimal("4.50");
        room.setWidthM(w);
        room.setDepthM(d);
        room.setAreaSqm(w.multiply(d));
        room.setSortOrder(count != null ? count.intValue() : 0);
        room.setLayoutSource(targetLayoutSource);
        roomMapper.insert(room);
        int snapshotVersion = bumpSnapshotVersion(householdId);
        return new RoomCreationResult(room, snapshotVersion);
    }

    @Transactional
    public FurnitureEntity createFurniture(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            String layoutSource
    ) {
        return createFurniture(
                householdId, roomId, name, shortName, templateType, pos, size, null, layoutSource);
    }

    @Transactional
    public FurnitureEntity createFurniture(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource
    ) {
        return createFurnitureWithVersion(
                householdId, roomId, name, shortName, templateType, pos, size, rotationY, layoutSource).furniture();
    }

    @Transactional
    public FurnitureCreationResult createFurnitureWithVersion(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            String layoutSource
    ) {
        return createFurnitureWithVersion(
                householdId, roomId, name, shortName, templateType, pos, size, null, layoutSource);
    }

    @Transactional
    public FurnitureCreationResult createFurnitureWithVersion(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource
    ) {
        Long creatorUserId = HouseholdContext.current()
                .filter(s -> householdId.equals(s.householdId()))
                .map(HouseholdContext.Snapshot::userId)
                .orElse(null);
        return createFurnitureWithVersion(
                householdId, roomId, name, shortName, templateType, pos, size, rotationY, layoutSource, creatorUserId);
    }

    @Transactional
    public FurnitureCreationResult createFurnitureWithVersion(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource,
            Long creatorUserId
    ) {
        // 先校验来源/旋转枚举：非法值 400 且不落库（缺省/未传按手工写入 MANUAL / 旋转缺省 0）。
        String targetLayoutSource = resolveLayoutSource(layoutSource);
        int targetRotationY = resolveCreateRotation(rotationY);
        RoomEntity room = roomMapper.selectById(roomId);
        if (room == null || !householdId.equals(room.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "房间不属于当前屋企");
        }
        // 吊柜（wall_cabinet）悬空默认中心高度 1.75m/默认尺寸对齐 ART-03（Q13：y ≥ 1.45 且 y - h/2 ≥ 0）；
        // 落地家具保持既有回退坐标/尺寸；显式传入的 pos/size 原样落库（后端校验允许 y = 1.75）。
        String resolvedTemplate = templateType != null ? templateType : "drawer_unit";
        boolean wallCabinet = "wall_cabinet".equals(resolvedTemplate);
        List<Double> fallbackPos = wallCabinet
                ? List.of(0.0, 1.75, -1.5)
                : List.of(0.0, 0.65, -1.5);
        List<Double> fallbackSize = wallCabinet
                ? List.of(2.30, 0.88, 0.55)
                : List.of(1.4, 1.3, 0.72);
        List<Double> targetPos = pos != null && pos.size() == 3 ? pos : fallbackPos;
        List<Double> targetSize = size != null && size.size() == 3 ? size : fallbackSize;

        FurnitureEntity fur = new FurnitureEntity();
        fur.setHouseholdId(householdId);
        fur.setRoomId(roomId);
        fur.setName(name.trim());
        fur.setShortName(shortName != null && !shortName.isBlank() ? shortName.trim() : name.trim());
        fur.setSubtitle("自定义储物柜体");
        fur.setTemplateType(resolvedTemplate);
        fur.setPosJson(jsonMapper.writeValueAsString(targetPos));
        fur.setSizeJson(jsonMapper.writeValueAsString(targetSize));
        fur.setRotationY(targetRotationY);
        fur.setLayoutSource(targetLayoutSource);
        fur.setVisibility(FurnitureVisibilityService.VISIBILITY_HOUSEHOLD);
        fur.setCreatedBy(creatorUserId);
        furnitureMapper.insert(fur);

        CompartmentEntity defaultComp = new CompartmentEntity();
        defaultComp.setHouseholdId(householdId);
        defaultComp.setFurnitureId(fur.getId());
        defaultComp.setName("默认储物格");
        defaultComp.setKind("drawer");
        defaultComp.setLocalOffsetJson("[0, 0, 0.02]");
        defaultComp.setSizeJson(jsonMapper.writeValueAsString(
                List.of(targetSize.get(0) * 0.84, Math.min(targetSize.get(1) * 0.42, 0.42), targetSize.get(2) * 0.82)
        ));
        defaultComp.setSlideDirJson("[0, 0, 0.45]");
        defaultComp.setSortOrder(0);
        compartmentMapper.insert(defaultComp);

        int snapshotVersion = bumpSnapshotVersion(householdId);
        return new FurnitureCreationResult(fur, snapshotVersion);
    }

    @Transactional
    public RoomCreationResult updateRoom(
            Long householdId,
            Long roomId,
            String name,
            BigDecimal widthM,
            BigDecimal depthM,
            String layoutSource
    ) {
        RoomEntity room = requireHouseholdRoom(householdId, roomId);
        // 来源表示「当前几何值的最后写入来源」：手工 PATCH 未显式传来源时按 MANUAL 落库。
        String targetLayoutSource = resolveLayoutSource(layoutSource);
        if (name != null) {
            String trimmed = name.trim();
            if (trimmed.isEmpty()) {
                throw new BizException(ErrorCode.BAD_REQUEST, "房间名称不能为空");
            }
            if (trimmed.length() > 64) {
                throw new BizException(ErrorCode.BAD_REQUEST, "房间名称不能超过 64 个字符");
            }
            room.setName(trimmed);
        }
        BigDecimal w = widthM != null ? validateRoomDimension(widthM, "房间宽度") : room.getWidthM();
        BigDecimal d = depthM != null ? validateRoomDimension(depthM, "房间深度") : room.getDepthM();
        room.setWidthM(w);
        room.setDepthM(d);
        room.setAreaSqm(w.multiply(d).setScale(2, java.math.RoundingMode.HALF_UP));
        room.setLayoutSource(targetLayoutSource);
        roomMapper.updateById(room);
        // 房间变小后，家具不能留在墙外：按旋转后的有效占位重新做 0.05m 网格 + 贴墙吸附。
        List<FurnitureEntity> roomFurnitures = furnitureMapper.selectList(
                new LambdaQueryWrapper<FurnitureEntity>().eq(FurnitureEntity::getRoomId, roomId)
        );
        for (FurnitureEntity furniture : roomFurnitures) {
            List<Double> size = parseVec3(furniture.getSizeJson(), List.of(1.4, 1.3, 0.72));
            List<Double> pos = parseVec3(furniture.getPosJson(), List.of(0.0, 0.65, -1.5));
            List<Double> snapped = snapPositionToRoom(
                    pos, size, furniture.getRotationY() == null ? 0 : furniture.getRotationY(), w, d);
            if (!snapped.equals(pos)) {
                furniture.setPosJson(jsonMapper.writeValueAsString(snapped));
                furnitureMapper.updateById(furniture);
            }
        }
        int snapshotVersion = bumpSnapshotVersion(householdId);
        return new RoomCreationResult(room, snapshotVersion);
    }

    /**
     * 删除房间：家具 → 抽屉/隔层 → 物品由数据库外键 {@code ON DELETE CASCADE} 级联清理，
     * 业务层只需按 householdId 校验归属并递增快照版本，不会留下孤儿行。
     */
    @Transactional
    public int deleteRoom(Long householdId, Long roomId) {
        requireHouseholdRoom(householdId, roomId);
        Long roomCount = roomMapper.selectCount(
                new LambdaQueryWrapper<RoomEntity>().eq(RoomEntity::getHouseholdId, householdId)
        );
        if (roomCount != null && roomCount <= 1) {
            throw new BizException(ErrorCode.BAD_REQUEST, "至少保留一个房间，无法删除最后一个房间");
        }
        roomMapper.deleteById(roomId);
        reindexRoomSortOrder(householdId);
        return bumpSnapshotVersion(householdId);
    }

    /** 重排房间：入参必须是当前屋企全部房间的完整集合，避免半量提交把顺序写成重复值。 */
    @Transactional
    public int reorderRooms(Long householdId, List<Long> roomIds) {
        List<RoomEntity> rooms = roomMapper.selectList(
                new LambdaQueryWrapper<RoomEntity>()
                        .eq(RoomEntity::getHouseholdId, householdId)
                        .orderByAsc(RoomEntity::getSortOrder, RoomEntity::getId)
        );
        if (roomIds == null || roomIds.size() != rooms.size()
                || new HashSet<>(roomIds).size() != rooms.size()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "房间顺序必须包含当前屋企全部房间且不能重复");
        }
        Map<Long, RoomEntity> byId = rooms.stream()
                .collect(Collectors.toMap(RoomEntity::getId, Function.identity()));
        for (int i = 0; i < roomIds.size(); i++) {
            RoomEntity room = byId.get(roomIds.get(i));
            if (room == null) {
                throw new BizException(ErrorCode.BAD_REQUEST, "房间顺序包含不属于当前屋企的房间");
            }
            room.setSortOrder(i);
            roomMapper.updateById(room);
        }
        return bumpSnapshotVersion(householdId);
    }

    @Transactional
    public FurnitureCreationResult updateFurniture(
            Long householdId,
            Long furnitureId,
            String name,
            String shortName,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource
    ) {
        FurnitureEntity furniture = requireHouseholdFurniture(householdId, furnitureId);
        // 来源表示「当前几何值的最后写入来源」：手工 PATCH 未显式传来源时按 MANUAL 落库。
        String targetLayoutSource = resolveLayoutSource(layoutSource);
        if (name != null) {
            String trimmed = name.trim();
            if (trimmed.isEmpty()) {
                throw new BizException(ErrorCode.BAD_REQUEST, "家具名称不能为空");
            }
            if (trimmed.length() > 96) {
                throw new BizException(ErrorCode.BAD_REQUEST, "家具名称不能超过 96 个字符");
            }
            furniture.setName(trimmed);
        }
        if (shortName != null) {
            String trimmed = shortName.trim();
            if (trimmed.isEmpty()) {
                throw new BizException(ErrorCode.BAD_REQUEST, "家具简称不能为空");
            }
            if (trimmed.length() > 32) {
                throw new BizException(ErrorCode.BAD_REQUEST, "家具简称不能超过 32 个字符");
            }
            furniture.setShortName(trimmed);
        }
        if (pos != null) {
            furniture.setPosJson(jsonMapper.writeValueAsString(validateVector(pos, "家具坐标", false)));
        }
        if (size != null) {
            List<Double> nextSize = validateVector(size, "家具尺寸", true);
            furniture.setSizeJson(jsonMapper.writeValueAsString(nextSize));
            // 家具缩小时抽屉不能比柜体还宽/高：按比例收口，偏移也夹在柜体内部，避免穿模。
            List<CompartmentEntity> compartments = compartmentMapper.selectList(
                    new LambdaQueryWrapper<CompartmentEntity>().eq(CompartmentEntity::getFurnitureId, furnitureId)
            );
            for (CompartmentEntity comp : compartments) {
                List<Double> compSize = parseVec3(comp.getSizeJson(), List.of(1.0, 0.36, 0.56));
                List<Double> compOffset = parseVec3(comp.getLocalOffsetJson(), List.of(0.0, 0.0, 0.02));
                List<Double> cappedSize = List.of(
                        round3(Math.min(compSize.get(0), Math.max(0.1, nextSize.get(0) * 0.94))),
                        round3(Math.min(compSize.get(1), Math.max(0.1, nextSize.get(1) * 0.94))),
                        round3(Math.min(compSize.get(2), Math.max(0.1, nextSize.get(2) * 0.94)))
                );
                double offsetY = Math.max(-nextSize.get(1) / 2, Math.min(nextSize.get(1) / 2, compOffset.get(1)));
                List<Double> cappedOffset = List.of(compOffset.get(0), round3(offsetY), compOffset.get(2));
                if (!cappedSize.equals(compSize)) {
                    comp.setSizeJson(jsonMapper.writeValueAsString(cappedSize));
                }
                if (!cappedOffset.equals(compOffset)) {
                    comp.setLocalOffsetJson(jsonMapper.writeValueAsString(cappedOffset));
                }
                if (!cappedSize.equals(compSize) || !cappedOffset.equals(compOffset)) {
                    compartmentMapper.updateById(comp);
                }
            }
        }
        if (rotationY != null) {
            if (!ALLOWED_ROTATIONS.contains(rotationY)) {
                throw new BizException(ErrorCode.BAD_REQUEST, "旋转角度仅支持 0/90/180/270 度");
            }
            furniture.setRotationY(rotationY);
        }
        furniture.setLayoutSource(targetLayoutSource);
        furnitureMapper.updateById(furniture);
        int snapshotVersion = bumpSnapshotVersion(householdId);
        return new FurnitureCreationResult(furniture, snapshotVersion);
    }

    /** 删除家具：其抽屉/隔层与物品由外键级联清理。 */
    @Transactional
    public int deleteFurniture(Long householdId, Long furnitureId) {
        requireHouseholdFurniture(householdId, furnitureId);
        furnitureMapper.deleteById(furnitureId);
        return bumpSnapshotVersion(householdId);
    }

    @Transactional
    public CompartmentEntity createCompartment(
            Long householdId,
            Long furnitureId,
            String name,
            String kind,
            List<Double> localOffset,
            List<Double> size,
            List<Double> slideDir
    ) {
        FurnitureEntity furniture = requireHouseholdFurniture(householdId, furnitureId);
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "抽屉名称不能为空");
        }
        if (trimmed.length() > 64) {
            throw new BizException(ErrorCode.BAD_REQUEST, "抽屉名称不能超过 64 个字符");
        }
        List<Double> furnitureSize = parseVec3(furniture.getSizeJson(), List.of(1.4, 1.3, 0.72));
        List<Double> targetSize = size != null
                ? validateVector(size, "抽屉尺寸", true)
                : List.of(
                        Math.max(0.1, furnitureSize.get(0) * 0.84),
                        Math.min(furnitureSize.get(1) * 0.42, 0.42),
                        Math.max(0.1, furnitureSize.get(2) * 0.82));
        List<Double> targetOffset = localOffset != null
                ? validateVector(localOffset, "抽屉相对位置", false)
                : List.of(0.0, 0.0, 0.02);
        List<Double> targetSlide = slideDir != null
                ? validateVector(slideDir, "抽屉滑出方向", false)
                : List.of(0.0, 0.0, 0.45);

        Long count = compartmentMapper.selectCount(
                new LambdaQueryWrapper<CompartmentEntity>().eq(CompartmentEntity::getFurnitureId, furnitureId)
        );
        CompartmentEntity comp = new CompartmentEntity();
        comp.setHouseholdId(householdId);
        comp.setFurnitureId(furnitureId);
        comp.setName(trimmed);
        comp.setKind(kind == null || kind.isBlank() ? "drawer" : kind.trim());
        comp.setLocalOffsetJson(jsonMapper.writeValueAsString(targetOffset));
        comp.setSizeJson(jsonMapper.writeValueAsString(targetSize));
        comp.setSlideDirJson(jsonMapper.writeValueAsString(targetSlide));
        comp.setSortOrder(count != null ? count.intValue() : 0);
        compartmentMapper.insert(comp);
        bumpSnapshotVersion(householdId);
        return comp;
    }

    @Transactional
    public CompartmentEntity updateCompartment(
            Long householdId,
            Long compartmentId,
            String name,
            String kind,
            List<Double> localOffset,
            List<Double> size,
            List<Double> slideDir,
            Integer sortOrder
    ) {
        CompartmentEntity comp = requireHouseholdCompartmentOnly(householdId, compartmentId);
        if (name != null) {
            String trimmed = name.trim();
            if (trimmed.isEmpty()) {
                throw new BizException(ErrorCode.BAD_REQUEST, "抽屉名称不能为空");
            }
            if (trimmed.length() > 64) {
                throw new BizException(ErrorCode.BAD_REQUEST, "抽屉名称不能超过 64 个字符");
            }
            comp.setName(trimmed);
        }
        if (kind != null && !kind.isBlank()) {
            comp.setKind(kind.trim());
        }
        if (localOffset != null) {
            comp.setLocalOffsetJson(jsonMapper.writeValueAsString(validateVector(localOffset, "抽屉相对位置", false)));
        }
        if (size != null) {
            comp.setSizeJson(jsonMapper.writeValueAsString(validateVector(size, "抽屉尺寸", true)));
        }
        if (slideDir != null) {
            comp.setSlideDirJson(jsonMapper.writeValueAsString(validateVector(slideDir, "抽屉滑出方向", false)));
        }
        if (sortOrder != null) {
            if (sortOrder < 0) {
                throw new BizException(ErrorCode.BAD_REQUEST, "抽屉顺序不能为负数");
            }
            comp.setSortOrder(sortOrder);
        }
        compartmentMapper.updateById(comp);
        bumpSnapshotVersion(householdId);
        return comp;
    }

    /** 删除抽屉：该抽屉下物品由外键级联清理（与 schema 语义一致，不留孤儿）。 */
    @Transactional
    public int deleteCompartment(Long householdId, Long compartmentId) {
        requireHouseholdCompartmentOnly(householdId, compartmentId);
        compartmentMapper.deleteById(compartmentId);
        return bumpSnapshotVersion(householdId);
    }

    /** 重排单件家具下的抽屉（sortOrder 落库，快照按 sortOrder,id 返回）。 */
    @Transactional
    public int reorderCompartments(Long householdId, Long furnitureId, List<Long> compartmentIds) {
        requireHouseholdFurniture(householdId, furnitureId);
        List<CompartmentEntity> comps = compartmentMapper.selectList(
                new LambdaQueryWrapper<CompartmentEntity>()
                        .eq(CompartmentEntity::getHouseholdId, householdId)
                        .eq(CompartmentEntity::getFurnitureId, furnitureId)
                        .orderByAsc(CompartmentEntity::getSortOrder, CompartmentEntity::getId)
        );
        if (compartmentIds == null || compartmentIds.size() != comps.size()
                || new HashSet<>(compartmentIds).size() != comps.size()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "抽屉顺序必须包含该家具全部抽屉且不能重复");
        }
        Map<Long, CompartmentEntity> byId = comps.stream()
                .collect(Collectors.toMap(CompartmentEntity::getId, Function.identity()));
        for (int i = 0; i < compartmentIds.size(); i++) {
            CompartmentEntity comp = byId.get(compartmentIds.get(i));
            if (comp == null) {
                throw new BizException(ErrorCode.BAD_REQUEST, "抽屉顺序包含不属于该家具的抽屉");
            }
            comp.setSortOrder(i);
            compartmentMapper.updateById(comp);
        }
        return bumpSnapshotVersion(householdId);
    }

    public RoomEntity requireHouseholdRoom(Long householdId, Long roomId) {
        RoomEntity room = roomMapper.selectById(roomId);
        if (room == null || !householdId.equals(room.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "房间不存在或不属于当前屋企");
        }
        return room;
    }

    public FurnitureEntity requireHouseholdFurniture(Long householdId, Long furnitureId) {
        FurnitureEntity furniture = furnitureMapper.selectById(furnitureId);
        if (furniture == null || !householdId.equals(furniture.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "家具不存在或不属于当前屋企");
        }
        return furniture;
    }

    public FurnitureSharesDto getFurnitureShares(Long householdId, Long furnitureId, Long operatorUserId) {
        FurnitureEntity fur = requireHouseholdFurniture(householdId, furnitureId);
        if (furnitureVisibilityService == null
                || !furnitureVisibilityService.canManageShares(householdId, fur, operatorUserId)) {
            throw new BizException(ErrorCode.FORBIDDEN, "仅屋主、管理员或家具创建者可查看共享设置");
        }
        String visibility = FurnitureVisibilityService.normalizeVisibility(fur.getVisibility());
        List<Long> sharedIds = FurnitureVisibilityService.VISIBILITY_RESTRICTED.equals(visibility)
                && furnitureSharedMemberMapper != null
                ? Optional.ofNullable(furnitureSharedMemberMapper.findSharedUserIds(householdId, furnitureId))
                        .orElse(List.of())
                : List.of();
        return new FurnitureSharesDto(furnitureId, visibility, sharedIds, getSnapshotVersion(householdId));
    }

    @Transactional
    public FurnitureSharesUpdateResult updateFurnitureShares(
            Long householdId,
            Long furnitureId,
            Long operatorUserId,
            String visibility,
            List<Long> sharedMemberIds,
            Integer expectedSnapshotVersion
    ) {
        FurnitureEntity fur = requireHouseholdFurniture(householdId, furnitureId);
        if (furnitureVisibilityService == null
                || !furnitureVisibilityService.canManageShares(householdId, fur, operatorUserId)) {
            throw new BizException(ErrorCode.FORBIDDEN, "仅屋主、管理员或家具创建者可调整共享设置");
        }
        String targetVisibility = FurnitureVisibilityService.validateVisibility(visibility);
        List<Long> normalizedMemberIds = normalizeAndValidateSharedMembers(householdId, sharedMemberIds);

        Set<Long> visibleBefore = furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fur);

        int nextVer;
        if (expectedSnapshotVersion != null) {
            Integer bumped = householdMapper.incrementAndGetSnapshotVersionIfMatches(
                    householdId, expectedSnapshotVersion);
            if (bumped == null) {
                throw new BizException(ErrorCode.CONFLICT, "空间版本已更新，请刷新后重试");
            }
            nextVer = bumped;
        } else {
            nextVer = bumpSnapshotVersion(householdId);
        }

        fur.setVisibility(targetVisibility);
        fur.setUpdatedAt(Instant.now());
        furnitureMapper.updateById(fur);

        if (furnitureSharedMemberMapper != null) {
            furnitureSharedMemberMapper.deleteByFurniture(householdId, furnitureId);
            if (FurnitureVisibilityService.VISIBILITY_RESTRICTED.equals(targetVisibility)) {
                for (Long uid : normalizedMemberIds) {
                    furnitureSharedMemberMapper.insertIgnore(furnitureId, householdId, uid);
                }
            }
        }
        List<Long> persistedSharedIds = FurnitureVisibilityService.VISIBILITY_RESTRICTED.equals(targetVisibility)
                ? normalizedMemberIds
                : List.of();

        Set<Long> visibleAfter = furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fur);
        Set<Long> affectedUserIds = new HashSet<>(visibleBefore);
        affectedUserIds.addAll(visibleAfter);

        return new FurnitureSharesUpdateResult(
                new FurnitureSharesDto(furnitureId, targetVisibility, persistedSharedIds, nextVer),
                Set.copyOf(affectedUserIds)
        );
    }

    public FurnitureAudience resolveFurnitureAudience(Long householdId, Long furnitureId) {
        if (furnitureId == null || furnitureVisibilityService == null) {
            return new FurnitureAudience(false, Set.of());
        }
        FurnitureEntity fur = furnitureMapper.selectById(furnitureId);
        if (fur == null || !householdId.equals(fur.getHouseholdId())
                || !FurnitureVisibilityService.isRestricted(fur)) {
            return new FurnitureAudience(false, Set.of());
        }
        return new FurnitureAudience(
                true, furnitureVisibilityService.resolveVisibleUserIdsForFurniture(householdId, fur));
    }

    public FurnitureAudience resolveCompartmentAudience(Long householdId, Long compartmentId) {
        if (compartmentId == null) {
            return new FurnitureAudience(false, Set.of());
        }
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            return new FurnitureAudience(false, Set.of());
        }
        return resolveFurnitureAudience(householdId, comp.getFurnitureId());
    }

    private List<Long> normalizeAndValidateSharedMembers(Long householdId, List<Long> sharedMemberIds) {
        if (sharedMemberIds == null || sharedMemberIds.isEmpty()) {
            return List.of();
        }
        for (Long uid : sharedMemberIds) {
            if (uid == null) {
                throw new BizException(ErrorCode.BAD_REQUEST, "共享成员 ID 不能为空");
            }
        }
        List<Long> distinctIds = sharedMemberIds.stream().distinct().sorted().toList();
        Set<Long> householdUserIds = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
        ).stream().map(HouseholdMemberEntity::getUserId).collect(Collectors.toSet());
        for (Long uid : distinctIds) {
            if (!householdUserIds.contains(uid)) {
                throw new BizException(ErrorCode.BAD_REQUEST, "共享成员必须属于当前屋企");
            }
        }
        return distinctIds;
    }

    private void reindexRoomSortOrder(Long householdId) {
        List<RoomEntity> rooms = roomMapper.selectList(
                new LambdaQueryWrapper<RoomEntity>()
                        .eq(RoomEntity::getHouseholdId, householdId)
                        .orderByAsc(RoomEntity::getSortOrder, RoomEntity::getId)
        );
        for (int i = 0; i < rooms.size(); i++) {
            RoomEntity room = rooms.get(i);
            if (!Integer.valueOf(i).equals(room.getSortOrder())) {
                room.setSortOrder(i);
                roomMapper.updateById(room);
            }
        }
    }

    private static BigDecimal validateRoomDimension(BigDecimal value, String label) {
        if (value == null || value.compareTo(BigDecimal.ZERO) <= 0
                || value.compareTo(BigDecimal.valueOf(50)) > 0) {
            throw new BizException(ErrorCode.BAD_REQUEST, label + "必须在 0 到 50 米之间");
        }
        return value;
    }

    /**
     * 写接口可选入参 layoutSource：null/未传 → MANUAL；非枚举值（含空白）→ 400 BAD_REQUEST，走统一错误信封。
     */
    static String resolveLayoutSource(String raw) {
        if (raw == null) {
            return LAYOUT_SOURCE_MANUAL;
        }
        if (!ALLOWED_LAYOUT_SOURCES.contains(raw)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "layoutSource 仅支持 MANUAL / ESTIMATED / SCANNED");
        }
        return raw;
    }

    /**
     * 创建家具可选入参 rotationY：缺省/未传 → 0；仅接受 0/90/180/270，其余（含 45 等）→ 400 BAD_REQUEST。
     */
    static int resolveCreateRotation(Integer raw) {
        if (raw == null) {
            return 0;
        }
        if (!ALLOWED_ROTATIONS.contains(raw)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "rotationY 仅支持 0/90/180/270 度");
        }
        return raw;
    }

    /** 快照回读归一：历史数据 layout_source 为 NULL 时一律按 MANUAL 下发，保证回读一致。 */
    static String readLayoutSource(String stored) {
        return stored == null ? LAYOUT_SOURCE_MANUAL : stored;
    }

    /** pos 允许负数（房间中心为原点）；size 必须为正数；两者都不接受 NaN / Infinity。 */
    private static List<Double> validateVector(List<Double> values, String label, boolean requirePositive) {
        if (values == null || values.size() != 3) {
            throw new BizException(ErrorCode.BAD_REQUEST, label + "必须是长度为 3 的数组");
        }
        for (Double v : values) {
            if (v == null || !Double.isFinite(v)) {
                throw new BizException(ErrorCode.BAD_REQUEST, label + "包含非法数值");
            }
            if (requirePositive && v <= 0) {
                throw new BizException(ErrorCode.BAD_REQUEST, label + "的每个分量必须大于 0");
            }
            if (Math.abs(v) > MAX_DIMENSION_M) {
                throw new BizException(ErrorCode.BAD_REQUEST, label + "超出允许范围（±" + MAX_DIMENSION_M + " 米）");
            }
        }
        return values;
    }

    private static final double GRID_STEP_M = 0.05;
    private static final double WALL_SNAP_M = 0.28;

    private static double round3(double value) {
        return Math.round(value * 1000) / 1000.0;
    }

    private static double snapGrid(double value) {
        return round3(Math.round(value / GRID_STEP_M) * GRID_STEP_M);
    }

    private static double clamp(double value, double min, double max) {
        return Math.max(min, Math.min(max, value));
    }

    /** 房间尺寸变化后把家具重新夹紧到新边界内（与前端 spaceLayout.snapFurniturePosition 同口径）。 */
    private static List<Double> snapPositionToRoom(
            List<Double> pos,
            List<Double> size,
            int rotationY,
            BigDecimal roomWidth,
            BigDecimal roomDepth
    ) {
        boolean swapped = Math.abs(rotationY % 180) == 90;
        double footprintW = swapped ? Math.abs(size.get(2)) : Math.abs(size.get(0));
        double footprintD = swapped ? Math.abs(size.get(0)) : Math.abs(size.get(2));
        double maxX = Math.max(0, roomWidth.doubleValue() / 2 - footprintW / 2);
        double maxZ = Math.max(0, roomDepth.doubleValue() / 2 - footprintD / 2);
        double x = clamp(snapGrid(pos.get(0)), -maxX, maxX);
        double z = clamp(snapGrid(pos.get(2)), -maxZ, maxZ);
        if (maxX >= WALL_SNAP_M && Math.abs(x) > GRID_STEP_M && maxX - Math.abs(x) <= WALL_SNAP_M) {
            x = Math.signum(x) * maxX;
        }
        if (maxZ >= WALL_SNAP_M && Math.abs(z) > GRID_STEP_M && maxZ - Math.abs(z) <= WALL_SNAP_M) {
            z = Math.signum(z) * maxZ;
        }
        return List.of(round3(x), pos.get(1), round3(z));
    }

    public int bumpSnapshotVersion(Long householdId) {
        Integer next = householdMapper.incrementAndGetSnapshotVersion(householdId);
        if (next == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }
        return next;
    }

    /** 读取当前快照版本（SSE 广播摘要用；不存在时按 404 抛出）。 */
    public int getSnapshotVersion(Long householdId) {
        HouseholdEntity hh = householdMapper.selectById(householdId);
        if (hh == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }
        return hh.getSnapshotVersion() == null ? 1 : hh.getSnapshotVersion();
    }

    private List<Double> parseVec3(String rawJson, List<Double> fallback) {
        if (rawJson == null || rawJson.isBlank()) return fallback;
        try {
            List<Double> parsed = jsonMapper.readValue(rawJson, DOUBLE_LIST_TYPE);
            return parsed != null && parsed.size() == 3 ? parsed : fallback;
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private static String formatRelativeTime(Instant createdAt) {
        if (createdAt == null) return "刚刚";
        long mins = Math.max(0, Duration.between(createdAt, Instant.now()).toMinutes());
        if (mins < 2) return "刚刚";
        if (mins < 60) return mins + " 分钟前";
        long hours = mins / 60;
        if (hours < 24) return hours + " 小时前";
        long days = hours / 24;
        return days == 1 ? "昨天" : days + " 天前";
    }
}
