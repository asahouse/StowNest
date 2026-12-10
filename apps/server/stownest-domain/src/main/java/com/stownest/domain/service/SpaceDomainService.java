package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.ActivityLogDto;
import com.stownest.domain.dto.SpaceDtos.CompartmentDto;
import com.stownest.domain.dto.SpaceDtos.FurnitureDto;
import com.stownest.domain.dto.SpaceDtos.HouseholdSnapshotDto;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.dto.SpaceDtos.MemberDto;
import com.stownest.domain.dto.SpaceDtos.RoomDto;
import com.stownest.domain.dto.SpaceDtos.RoomSizeDto;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import org.apache.skywalking.apm.toolkit.trace.Tag;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class SpaceDomainService {

    private static final TypeReference<List<Double>> DOUBLE_LIST_TYPE = new TypeReference<>() {};

    private final JsonMapper jsonMapper = JsonMapper.builder().build();
    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final UserMapper userMapper;
    private final RoomMapper roomMapper;
    private final FurnitureMapper furnitureMapper;
    private final CompartmentMapper compartmentMapper;
    private final ItemMapper itemMapper;
    private final ActivityLogMapper activityLogMapper;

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
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.userMapper = userMapper;
        this.roomMapper = roomMapper;
        this.furnitureMapper = furnitureMapper;
        this.compartmentMapper = compartmentMapper;
        this.itemMapper = itemMapper;
        this.activityLogMapper = activityLogMapper;
    }

    @Trace(operationName = "LoadHouseholdSnapshot")
    @Tag(key = "householdId", value = "arg[0]")
    public HouseholdSnapshotDto getSnapshot(Long householdId, HouseholdRole viewerRole) {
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

        Map<Long, List<CompartmentDto>> compByFur = compEntities.stream()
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

        Map<Long, List<FurnitureDto>> furByRoom = furEntities.stream()
                .collect(Collectors.groupingBy(
                        FurnitureEntity::getRoomId,
                        Collectors.mapping(f -> new FurnitureDto(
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
                                allMemberIds
                        ), Collectors.toList())
                ));

        List<RoomDto> rooms = roomEntities.stream().map(r -> new RoomDto(
                String.valueOf(r.getId()),
                r.getName(),
                r.getAreaSqm(),
                r.getSortOrder(),
                new RoomSizeDto(r.getWidthM(), r.getDepthM()),
                furByRoom.getOrDefault(r.getId(), List.of())
        )).toList();

        List<ItemEntity> itemEntities = itemMapper.selectList(
                new LambdaQueryWrapper<ItemEntity>()
                        .eq(ItemEntity::getHouseholdId, householdId)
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
                it.getVersion() == null ? 1 : it.getVersion()
        )).toList();

        List<ActivityLogEntity> logEntities = activityLogMapper.selectList(
                new LambdaQueryWrapper<ActivityLogEntity>()
                        // V7：household_id 已可空（解散后置空）。显式排除空归属行，避免任何人误以为
                        // "household_id = ?" 会带到已解散屋企的审计行；解散行也不得进入成员活动流。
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

    public CompartmentEntity requireHouseholdCompartment(Long householdId, Long compartmentId) {
        CompartmentEntity comp = compartmentMapper.selectById(compartmentId);
        if (comp == null || !householdId.equals(comp.getHouseholdId())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企");
        }
        return comp;
    }

    @Transactional
    public RoomEntity createRoom(Long householdId, String name, BigDecimal widthM, BigDecimal depthM) {
        return createRoomWithVersion(householdId, name, widthM, depthM).room();
    }

    @Transactional
    public RoomCreationResult createRoomWithVersion(Long householdId, String name, BigDecimal widthM, BigDecimal depthM) {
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
            List<Double> size
    ) {
        return createFurnitureWithVersion(householdId, roomId, name, shortName, templateType, pos, size).furniture();
    }

    @Transactional
    public FurnitureCreationResult createFurnitureWithVersion(
            Long householdId,
            Long roomId,
            String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size
    ) {
        RoomEntity room = roomMapper.selectById(roomId);
        if (room == null || !householdId.equals(room.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "房间不属于当前屋企");
        }
        List<Double> targetPos = pos != null && pos.size() == 3 ? pos : List.of(0.0, 0.65, -1.5);
        List<Double> targetSize = size != null && size.size() == 3 ? size : List.of(1.4, 1.3, 0.72);

        FurnitureEntity fur = new FurnitureEntity();
        fur.setHouseholdId(householdId);
        fur.setRoomId(roomId);
        fur.setName(name.trim());
        fur.setShortName(shortName != null && !shortName.isBlank() ? shortName.trim() : name.trim());
        fur.setSubtitle("自定义储物柜体");
        fur.setTemplateType(templateType != null ? templateType : "drawer_unit");
        fur.setPosJson(jsonMapper.writeValueAsString(targetPos));
        fur.setSizeJson(jsonMapper.writeValueAsString(targetSize));
        fur.setRotationY(0);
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

    public int bumpSnapshotVersion(Long householdId) {
        Integer next = householdMapper.incrementAndGetSnapshotVersion(householdId);
        if (next == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }
        return next;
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
