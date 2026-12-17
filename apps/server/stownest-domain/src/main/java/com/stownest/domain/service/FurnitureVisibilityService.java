package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.FurnitureSharedMemberMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import org.springframework.stereotype.Service;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 单柜级隐私可见性单点判定服务（PKG-06 / REQ-16）。
 *
 * <p>所有读入口、写入口、媒体校验、共享管理与 SSE 受众解析均收敛至此单一谓词：
 * {@code OWNER/ADMIN} 或 {@code visibility = 'HOUSEHOLD'} 或 {@code created_by = viewerUserId}
 * 或命中 {@code furniture_shared_members} 白名单；{@code viewerUserId == null} 时强制 fail-closed
 * （仅 {@code HOUSEHOLD} 可见）。
 */
@Service
public class FurnitureVisibilityService {

    public static final String VISIBILITY_HOUSEHOLD = "HOUSEHOLD";
    public static final String VISIBILITY_RESTRICTED = "RESTRICTED";
    public static final Set<String> ALLOWED_VISIBILITIES = Set.of(VISIBILITY_HOUSEHOLD, VISIBILITY_RESTRICTED);

    private final FurnitureMapper furnitureMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final FurnitureSharedMemberMapper furnitureSharedMemberMapper;

    public FurnitureVisibilityService(
            FurnitureMapper furnitureMapper,
            HouseholdMemberMapper householdMemberMapper,
            FurnitureSharedMemberMapper furnitureSharedMemberMapper
    ) {
        this.furnitureMapper = furnitureMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.furnitureSharedMemberMapper = furnitureSharedMemberMapper;
    }

    public static String normalizeVisibility(String raw) {
        return VISIBILITY_RESTRICTED.equals(raw) ? VISIBILITY_RESTRICTED : VISIBILITY_HOUSEHOLD;
    }

    public static String validateVisibility(String raw) {
        if (raw == null || !ALLOWED_VISIBILITIES.contains(raw)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "visibility 仅支持 HOUSEHOLD / RESTRICTED");
        }
        return raw;
    }

    public static boolean isRestricted(FurnitureEntity furniture) {
        return furniture != null && VISIBILITY_RESTRICTED.equals(furniture.getVisibility());
    }

    public HouseholdRole findMemberRole(Long householdId, Long userId) {
        if (householdId == null || userId == null) {
            return null;
        }
        String role = householdMemberMapper.findRole(householdId, userId);
        if (role == null || role.isBlank()) {
            return null;
        }
        return HouseholdRole.valueOf(role);
    }

    public boolean isFurnitureVisible(Long householdId, FurnitureEntity furniture, Long viewerUserId) {
        if (furniture == null || householdId == null || !householdId.equals(furniture.getHouseholdId())) {
            return false;
        }
        if (viewerUserId == null) {
            return !isRestricted(furniture);
        }
        HouseholdRole role = findMemberRole(householdId, viewerUserId);
        if (role == null) {
            return false;
        }
        if (!isRestricted(furniture)
                || role == HouseholdRole.OWNER
                || role == HouseholdRole.ADMIN
                || Objects.equals(viewerUserId, furniture.getCreatedBy())) {
            return true;
        }
        return furnitureSharedMemberMapper.isSharedWithUser(householdId, furniture.getId(), viewerUserId);
    }

    public List<FurnitureEntity> filterVisibleFurnitures(
            Long householdId,
            Long viewerUserId,
            List<FurnitureEntity> furnitures,
            Map<Long, List<Long>> sharedUsersByFur
    ) {
        if (furnitures == null || furnitures.isEmpty() || householdId == null) {
            return List.of();
        }
        if (viewerUserId == null) {
            return furnitures.stream()
                    .filter(f -> householdId.equals(f.getHouseholdId()) && !isRestricted(f))
                    .toList();
        }
        HouseholdRole role = findMemberRole(householdId, viewerUserId);
        if (role == null) {
            return List.of();
        }
        if (role == HouseholdRole.OWNER || role == HouseholdRole.ADMIN) {
            return furnitures.stream()
                    .filter(f -> householdId.equals(f.getHouseholdId()))
                    .toList();
        }
        Set<Long> sharedFurIds;
        if (sharedUsersByFur == null) {
            List<Long> rawIds = furnitureSharedMemberMapper.findSharedFurnitureIdsByUser(householdId, viewerUserId);
            sharedFurIds = rawIds == null ? Set.of() : Set.copyOf(rawIds);
        } else {
            sharedFurIds = Set.of();
        }
        return furnitures.stream()
                .filter(f -> {
                    if (!householdId.equals(f.getHouseholdId())) {
                        return false;
                    }
                    if (!isRestricted(f) || Objects.equals(viewerUserId, f.getCreatedBy())) {
                        return true;
                    }
                    if (sharedUsersByFur != null) {
                        return sharedUsersByFur.getOrDefault(f.getId(), List.of()).contains(viewerUserId);
                    }
                    return sharedFurIds.contains(f.getId());
                })
                .toList();
    }

    public Set<Long> resolveVisibleFurnitureIds(Long householdId, Long viewerUserId) {
        if (householdId == null) {
            return Set.of();
        }
        List<FurnitureEntity> furnitures = furnitureMapper.selectList(
                new LambdaQueryWrapper<FurnitureEntity>().eq(FurnitureEntity::getHouseholdId, householdId)
        );
        return filterVisibleFurnitures(householdId, viewerUserId, furnitures, null).stream()
                .map(FurnitureEntity::getId)
                .collect(Collectors.toSet());
    }

    public FurnitureEntity requireVisibleFurniture(Long householdId, Long furnitureId, Long viewerUserId) {
        FurnitureEntity furniture = furnitureId != null ? furnitureMapper.selectById(furnitureId) : null;
        if (furniture == null || householdId == null || !householdId.equals(furniture.getHouseholdId())) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "家具不存在或不属于当前屋企");
        }
        if (!isFurnitureVisible(householdId, furniture, viewerUserId)) {
            throw new BizException(ErrorCode.FORBIDDEN, "无权访问该受限家具");
        }
        return furniture;
    }

    public boolean canManageShares(Long householdId, FurnitureEntity furniture, Long operatorUserId) {
        if (operatorUserId == null || furniture == null || householdId == null
                || !householdId.equals(furniture.getHouseholdId())) {
            return false;
        }
        HouseholdRole role = findMemberRole(householdId, operatorUserId);
        if (role == null) {
            return false;
        }
        return role == HouseholdRole.OWNER
                || role == HouseholdRole.ADMIN
                || Objects.equals(operatorUserId, furniture.getCreatedBy());
    }

    public Set<Long> resolveVisibleUserIdsForFurniture(Long householdId, Long furnitureId) {
        if (householdId == null || furnitureId == null) {
            return Set.of();
        }
        FurnitureEntity furniture = furnitureMapper.selectById(furnitureId);
        return resolveVisibleUserIdsForFurniture(householdId, furniture);
    }

    public Set<Long> resolveVisibleUserIdsForFurniture(Long householdId, FurnitureEntity furniture) {
        if (furniture == null || householdId == null || !householdId.equals(furniture.getHouseholdId())) {
            return Set.of();
        }
        List<HouseholdMemberEntity> members = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
        );
        if (members == null || members.isEmpty()) {
            return Set.of();
        }
        if (!isRestricted(furniture)) {
            return members.stream().map(HouseholdMemberEntity::getUserId).collect(Collectors.toSet());
        }
        List<Long> rawShared = furnitureSharedMemberMapper.findSharedUserIds(householdId, furniture.getId());
        Set<Long> sharedUserIds = rawShared == null ? Set.of() : new HashSet<>(rawShared);
        return members.stream()
                .filter(m -> HouseholdRole.OWNER.name().equals(m.getRole())
                        || HouseholdRole.ADMIN.name().equals(m.getRole())
                        || Objects.equals(m.getUserId(), furniture.getCreatedBy())
                        || sharedUserIds.contains(m.getUserId()))
                .map(HouseholdMemberEntity::getUserId)
                .collect(Collectors.toSet());
    }
}
