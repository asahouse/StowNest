package com.stownest.domain.dto;

import java.time.Instant;

/**
 * PKG-02 家庭管理（成员 / 邀请码生命周期）对外视图对象。
 */
public final class HouseholdDtos {

    private HouseholdDtos() {
    }

    /**
     * 成员管理列表项。
     *
     * <p>不含 {@code lastActiveAt}：当前 users 表未持久化最近活跃时间，宁可缺字段也不返回伪造值。
     */
    public record HouseholdMemberView(
            Long userId,
            String displayName,
            String initials,
            String avatarBg,
            String role,
            Instant joinedAt
    ) {
    }

    public record HouseholdInviteView(
            Long inviteId,
            String inviteCode,
            String defaultRole,
            Instant expiresAt,
            Integer maxUses,
            Integer usedCount,
            boolean revoked,
            boolean expired,
            Long createdBy,
            Instant createdAt
    ) {
    }

    public record MemberRemovalResult(Long householdId, Long removedUserId, int snapshotVersion) {
    }

    public record MembershipExitResult(Long householdId, Long userId, int snapshotVersion) {
    }

    public record OwnershipTransferResult(Long householdId, Long previousOwnerUserId, Long newOwnerUserId) {
    }
}
