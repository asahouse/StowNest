package com.stownest.domain.dto;

import com.stownest.common.security.HouseholdRole;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class SpaceDtos {

    private SpaceDtos() {
    }

    public record HouseholdSummary(
            Long householdId,
            String name,
            HouseholdRole role,
            int snapshotVersion
    ) {
    }

    public record MemberDto(
            Long userId,
            String name,
            String initials,
            String avatarBg,
            HouseholdRole role
    ) {
    }

    public record CompartmentDto(
            String id,
            String furnitureId,
            String parentId,
            String name,
            String kind,
            List<Double> localOffset,
            List<Double> size,
            List<Double> slideDir
    ) {
    }

    public record FurnitureDto(
            String id,
            String roomId,
            String name,
            String shortName,
            String subtitle,
            String templateType,
            List<Double> pos,
            List<Double> size,
            int rotationY,
            List<CompartmentDto> compartments,
            List<Long> sharedMemberIds,
            String layoutSource,
            String visibility
    ) {
    }

    public record FurnitureSharesDto(
            Long furnitureId,
            String visibility,
            List<Long> sharedMemberIds,
            Integer snapshotVersion
    ) {
    }

    public record RoomSizeDto(
            BigDecimal w,
            BigDecimal d
    ) {
    }

    public record RoomDto(
            String id,
            String name,
            BigDecimal areaSqm,
            int sortOrder,
            RoomSizeDto size,
            List<FurnitureDto> furnitures,
            String layoutSource
    ) {
    }

    public record ItemDto(
            String id,
            Long householdId,
            String compartmentId,
            String name,
            String category,
            String icon,
            int quantity,
            LocalDate expireAt,
            boolean seasonal,
            String takenByName,
            String updatedByName,
            int version,
            String batchId
    ) {
    }

    public record ActivityLogDto(
            String id,
            String time,
            String member,
            String action,
            String roomLabel,
            Instant createdAt
    ) {
    }

    public record HouseholdSnapshotDto(
            Long householdId,
            String name,
            HouseholdRole myRole,
            int snapshotVersion,
            List<MemberDto> members,
            List<RoomDto> rooms,
            List<ItemDto> items,
            List<ActivityLogDto> logs
    ) {
    }
}
