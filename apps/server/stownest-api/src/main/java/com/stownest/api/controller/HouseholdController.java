package com.stownest.api.controller;

import cn.dev33.satoken.stp.StpUtil;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.HouseholdDtos.HouseholdInviteView;
import com.stownest.domain.dto.HouseholdDtos.HouseholdMemberView;
import com.stownest.domain.dto.HouseholdDtos.MemberRemovalResult;
import com.stownest.domain.dto.HouseholdDtos.MembershipExitResult;
import com.stownest.domain.dto.HouseholdDtos.OwnershipTransferResult;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.service.HouseholdDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@Tag(name = "Households", description = "屋企空间与多家庭交叉成员管理")
@RestController
@RequestMapping("/api/v1/households")
public class HouseholdController {

    private final HouseholdDomainService householdDomainService;
    private final RedisRateLimitService rateLimitService;
    private final HouseholdEventBroker eventBroker;

    public HouseholdController(
            HouseholdDomainService householdDomainService,
            RedisRateLimitService rateLimitService,
            HouseholdEventBroker eventBroker
    ) {
        this.householdDomainService = householdDomainService;
        this.rateLimitService = rateLimitService;
        this.eventBroker = eventBroker;
    }

    public record CreateHouseholdRequest(@NotBlank String name) {}
    public record InviteRequest(HouseholdRole defaultRole) {}
    public record JoinHouseholdRequest(@NotBlank String inviteCode) {}
    public record ChangeRoleRequest(@NotNull HouseholdRole role) {}
    public record TransferOwnerRequest(@NotNull Long targetUserId) {}
    public record DissolveHouseholdRequest(@NotBlank String confirmName) {}

    @Operation(summary = "列出当前账号所属的所有屋企及角色")
    @GetMapping
    public ApiResponse<List<HouseholdSummary>> listMyHouseholds() {
        return ApiResponse.ok(householdDomainService.listUserHouseholds(StpUtil.getLoginIdAsLong()));
    }

    @Operation(summary = "创建新屋企（创建人默认成为 OWNER）")
    @PostMapping
    public ApiResponse<HouseholdSummary> create(@Valid @RequestBody CreateHouseholdRequest req) {
        return ApiResponse.ok(householdDomainService.createHousehold(StpUtil.getLoginIdAsLong(), req.name()));
    }

    @Operation(summary = "生成 6 位家庭邀请码（需 ADMIN 及以上角色）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/{householdId}/invites")
    public ApiResponse<Map<String, Object>> createInvite(
            @PathVariable Long householdId,
            @RequestBody(required = false) InviteRequest req) {
        HouseholdRole targetRole = req != null && req.defaultRole() != null ? req.defaultRole() : HouseholdRole.MEMBER;
        HouseholdInviteEntity invite = householdDomainService.createInvite(
                householdId, HouseholdContext.requireUserId(), targetRole
        );
        return ApiResponse.ok(Map.of(
                "householdId", invite.getHouseholdId(),
                "inviteId", invite.getId(),
                "inviteCode", invite.getInviteCode(),
                "defaultRole", invite.getDefaultRole(),
                "expiresAt", invite.getExpiresAt(),
                "maxUses", invite.getMaxUses(),
                "usedCount", invite.getUsedCount() == null ? 0 : invite.getUsedCount()
        ));
    }

    @Operation(summary = "邀请码列表（含已撤销/已过期条目，需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @GetMapping("/{householdId}/invites")
    public ApiResponse<List<HouseholdInviteView>> listInvites(@PathVariable Long householdId) {
        return ApiResponse.ok(householdDomainService.listInvites(householdId));
    }

    @Operation(summary = "撤销邀请码（ADMIN/OWNER 或创建者；已过期/已撤销幂等返回）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/{householdId}/invites/{inviteId}/revoke")
    public ApiResponse<HouseholdInviteView> revokeInvite(
            @PathVariable Long householdId,
            @PathVariable Long inviteId) {
        return ApiResponse.ok(householdDomainService.revokeInvite(
                householdId, inviteId, HouseholdContext.requireUserId()));
    }

    @Operation(summary = "输入邀请码加入他人屋企（行锁串行化，按 userId 限流）")
    @PostMapping("/join")
    public ApiResponse<HouseholdSummary> join(@Valid @RequestBody JoinHouseholdRequest req) {
        long userId = StpUtil.getLoginIdAsLong();
        rateLimitService.checkInviteJoinAllowed(userId);
        return ApiResponse.ok(householdDomainService.joinByInviteCode(userId, req.inviteCode()));
    }

    @Operation(summary = "家庭成员列表（VIEWER 及以上）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/{householdId}/members")
    public ApiResponse<List<HouseholdMemberView>> listMembers(@PathVariable Long householdId) {
        return ApiResponse.ok(householdDomainService.listMembers(householdId));
    }

    @Operation(summary = "移除成员（ADMIN/OWNER；OWNER 不可被移除，自己请用退出屋企）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @DeleteMapping("/{householdId}/members/{memberUserId}")
    public ApiResponse<MemberRemovalResult> removeMember(
            @PathVariable Long householdId,
            @PathVariable Long memberUserId) {
        MemberRemovalResult result = householdDomainService.removeMember(
                householdId, HouseholdContext.requireUserId(), memberUserId);
        // 被移除者立即失去成员资格：断掉其 SSE 长连接，避免继续收到家庭动态
        eventBroker.disconnectUser(householdId, memberUserId);
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "snapshotVersion", result.snapshotVersion(),
                "summary", "家庭成员已更新"
        ));
        return ApiResponse.ok(result);
    }

    @Operation(summary = "主动退出屋企（唯一屋主需先转让或解散）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @PostMapping("/{householdId}/leave")
    public ApiResponse<MembershipExitResult> leave(@PathVariable Long householdId) {
        MembershipExitResult result = householdDomainService.leaveHousehold(
                householdId, HouseholdContext.requireUserId());
        eventBroker.disconnectUser(householdId, result.userId());
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "snapshotVersion", result.snapshotVersion(),
                "summary", "家庭成员已更新"
        ));
        return ApiResponse.ok(result);
    }

    @Operation(summary = "转让屋主（仅当前 OWNER，事务内无中间态）")
    @RequireHouseholdRole(HouseholdRole.OWNER)
    @PostMapping("/{householdId}/transfer-owner")
    public ApiResponse<OwnershipTransferResult> transferOwner(
            @PathVariable Long householdId,
            @Valid @RequestBody TransferOwnerRequest req) {
        OwnershipTransferResult result = householdDomainService.transferOwnership(
                householdId, HouseholdContext.requireUserId(), req.targetUserId());
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "summary", "屋企屋主已转让"
        ));
        return ApiResponse.ok(result);
    }

    @Operation(summary = "解散屋企（需输入完全一致的屋企名，仅 OWNER）")
    @RequireHouseholdRole(HouseholdRole.OWNER)
    @DeleteMapping("/{householdId}")
    public ApiResponse<Map<String, Object>> dissolve(
            @PathVariable Long householdId,
            @Valid @RequestBody DissolveHouseholdRequest req) {
        List<Long> affectedMembers = householdDomainService.dissolveHousehold(
                householdId, HouseholdContext.requireUserId(), req.confirmName());
        for (Long memberUserId : affectedMembers) {
            eventBroker.disconnectUser(householdId, memberUserId);
        }
        return ApiResponse.ok(Map.of("householdId", householdId, "dissolved", true));
    }

    @Operation(summary = "调整家庭成员角色并立即失效缓存（需 OWNER）")
    @RequireHouseholdRole(HouseholdRole.OWNER)
    @PatchMapping("/{householdId}/members/{memberUserId}/role")
    public ApiResponse<Map<String, Object>> updateMemberRole(
            @PathVariable Long householdId,
            @PathVariable Long memberUserId,
            @Valid @RequestBody ChangeRoleRequest req) {
        HouseholdRole updated = householdDomainService.updateMemberRole(householdId, memberUserId, req.role());
        return ApiResponse.ok(Map.of(
                "householdId", householdId,
                "memberUserId", memberUserId,
                "newRole", updated
        ));
    }
}
