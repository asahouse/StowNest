package com.stownest.api.controller;

import cn.dev33.satoken.stp.StpUtil;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.service.HouseholdDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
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

    public HouseholdController(HouseholdDomainService householdDomainService) {
        this.householdDomainService = householdDomainService;
    }

    public record CreateHouseholdRequest(@NotBlank String name) {}
    public record InviteRequest(HouseholdRole defaultRole) {}
    public record JoinHouseholdRequest(@NotBlank String inviteCode) {}
    public record ChangeRoleRequest(@NotNull HouseholdRole role) {}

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
                "inviteCode", invite.getInviteCode(),
                "defaultRole", invite.getDefaultRole(),
                "expiresAt", invite.getExpiresAt()
        ));
    }

    @Operation(summary = "输入邀请码加入他人屋企")
    @PostMapping("/join")
    public ApiResponse<HouseholdSummary> join(@Valid @RequestBody JoinHouseholdRequest req) {
        return ApiResponse.ok(householdDomainService.joinByInviteCode(StpUtil.getLoginIdAsLong(), req.inviteCode()));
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
