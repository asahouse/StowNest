package com.stownest.api;

import com.stownest.api.controller.HouseholdController;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.aspect.HouseholdPermissionAspect;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.HouseholdDtos.HouseholdInviteView;
import com.stownest.domain.dto.HouseholdDtos.HouseholdMemberView;
import com.stownest.domain.dto.HouseholdDtos.MemberRemovalResult;
import com.stownest.domain.dto.HouseholdDtos.MembershipExitResult;
import com.stownest.domain.dto.HouseholdDtos.OwnershipTransferResult;
import com.stownest.domain.service.HouseholdDomainService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.web.context.request.RequestContextHolder;

import java.lang.reflect.Method;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * PKG-02 端点级权限矩阵（VIEWER / MEMBER / ADMIN / OWNER × 全部家庭管理端点）。
 *
 * <p>走的是真实 {@link HouseholdController} + 真实 {@link HouseholdPermissionAspect}（仅替换
 * Sa-Token 取 userId 与 Redis 角色查询），因此验证的是「注解 + 切面 + 控制器」整条链路，
 * 而不是只看注解字面值。
 */
class HouseholdManagementRbacTest {

    private static final long HH = 1001L;
    private static final long ACTOR = 2L;
    private static final long TARGET = 3L;

    private HouseholdDomainService service;
    private HouseholdRoleCacheService roleCacheService;
    private HouseholdEventBroker eventBroker;
    private HouseholdController target;
    private HouseholdController proxy;

    @BeforeEach
    void setUp() {
        service = mock(HouseholdDomainService.class);
        roleCacheService = mock(HouseholdRoleCacheService.class);
        eventBroker = mock(HouseholdEventBroker.class);
        target = new HouseholdController(service, mock(RedisRateLimitService.class), eventBroker);

        HouseholdPermissionAspect aspect = new HouseholdPermissionAspect(roleCacheService) {
            @Override
            protected long currentUserId() {
                return ACTOR;
            }
        };
        AspectJProxyFactory factory = new AspectJProxyFactory(target);
        factory.addAspect(aspect);
        proxy = factory.getProxy();

        when(service.listMembers(HH)).thenReturn(List.<HouseholdMemberView>of());
        when(service.listInvites(HH)).thenReturn(List.<HouseholdInviteView>of());
        when(service.revokeInvite(anyLong(), anyLong(), anyLong())).thenReturn(new HouseholdInviteView(
                11L, "ABC123", "MEMBER", Instant.now(), 10, 0, true, false, ACTOR, Instant.now()));
        when(service.removeMember(anyLong(), anyLong(), anyLong()))
                .thenReturn(new MemberRemovalResult(HH, TARGET, 13));
        when(service.leaveHousehold(anyLong(), anyLong()))
                .thenReturn(new MembershipExitResult(HH, ACTOR, 13));
        when(service.transferOwnership(anyLong(), anyLong(), anyLong()))
                .thenReturn(new OwnershipTransferResult(HH, ACTOR, TARGET));
    }

    @AfterEach
    void tearDown() {
        HouseholdContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    /** 以给定角色执行一次端点调用，返回是否被 403 拦下。 */
    private boolean denied(HouseholdRole role, Consumer<HouseholdController> call) {
        if (role == null) {
            when(roleCacheService.resolveRole(HH, ACTOR)).thenReturn(Optional.empty());
        } else {
            when(roleCacheService.resolveRole(HH, ACTOR)).thenReturn(Optional.of(role));
        }
        try {
            call.accept(proxy);
            return false;
        } catch (BizException ex) {
            assertThat(ex.getErrorCode())
                    .as("角色 %s 的拒绝必须是 HOUSEHOLD_ACCESS_DENIED 而不是其它错误", role)
                    .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED);
            return true;
        }
    }

    private void assertMatrix(Consumer<HouseholdController> call, HouseholdRole required, String endpoint) {
        for (HouseholdRole role : HouseholdRole.values()) {
            boolean shouldDeny = !role.atLeast(required);
            assertThat(denied(role, call))
                    .as("%s 在角色 %s 下应%s被拒绝", endpoint, role, shouldDeny ? "" : "不")
                    .isEqualTo(shouldDeny);
        }
    }

    @Test
    @DisplayName("GET /members 需要 VIEWER；GET /invites、POST revoke、DELETE member 需要 ADMIN")
    void memberAndInviteReadEndpointsFollowRoleMatrix() {
        assertMatrix(c -> c.listMembers(HH), HouseholdRole.VIEWER, "GET /members");
        assertMatrix(c -> c.listInvites(HH), HouseholdRole.ADMIN, "GET /invites");
        assertMatrix(c -> c.revokeInvite(HH, 11L), HouseholdRole.ADMIN, "POST /invites/{id}/revoke");
        assertMatrix(c -> c.removeMember(HH, TARGET), HouseholdRole.ADMIN, "DELETE /members/{id}");
        assertMatrix(c -> c.leave(HH), HouseholdRole.VIEWER, "POST /leave");
        assertMatrix(c -> c.transferOwner(HH, new HouseholdController.TransferOwnerRequest(TARGET)),
                HouseholdRole.OWNER, "POST /transfer-owner");
        assertMatrix(c -> c.dissolve(HH, new HouseholdController.DissolveHouseholdRequest("我的屋企")),
                HouseholdRole.OWNER, "DELETE /households/{id}");
    }

    @Test
    @DisplayName("非成员调用任何家庭管理端点均 403；GET /members 对 VIEWER 放行（只读角色可读成员）")
    void nonMemberIsAlwaysDeniedButViewerCanReadMembers() {
        assertThat(denied(null, c -> c.listMembers(HH))).isTrue();
        assertThat(denied(null, c -> c.leave(HH))).isTrue();
        assertThat(denied(HouseholdRole.VIEWER, c -> c.listMembers(HH))).isFalse();
        assertThat(denied(HouseholdRole.VIEWER, c -> c.leave(HH))).isFalse();
    }

    @Test
    @DisplayName("邀请码兑换只要求登录，不挂屋企角色注解（兑换时还不是成员）")
    void joinEndpointOnlyRequiresLogin() throws Exception {
        Method join = HouseholdController.class.getMethod("join", HouseholdController.JoinHouseholdRequest.class);
        assertThat(join.getAnnotation(RequireHouseholdRole.class))
                .as("POST /households/join 不应声明屋企角色，否则新用户永远无法加入")
                .isNull();
    }

    @Test
    @DisplayName("控制器注解的最低角色与契约一致，防止有人悄悄降级")
    void annotationThresholdsMatchContract() throws Exception {
        assertThat(roleOf("listMembers", Long.class)).isEqualTo(HouseholdRole.VIEWER);
        assertThat(roleOf("listInvites", Long.class)).isEqualTo(HouseholdRole.ADMIN);
        assertThat(roleOf("revokeInvite", Long.class, Long.class)).isEqualTo(HouseholdRole.ADMIN);
        assertThat(roleOf("removeMember", Long.class, Long.class)).isEqualTo(HouseholdRole.ADMIN);
        assertThat(roleOf("leave", Long.class)).isEqualTo(HouseholdRole.VIEWER);
        assertThat(roleOf("transferOwner", Long.class, HouseholdController.TransferOwnerRequest.class))
                .isEqualTo(HouseholdRole.OWNER);
        assertThat(roleOf("dissolve", Long.class, HouseholdController.DissolveHouseholdRequest.class))
                .isEqualTo(HouseholdRole.OWNER);
        assertThat(roleOf("createInvite", Long.class, HouseholdController.InviteRequest.class))
                .isEqualTo(HouseholdRole.ADMIN);
        assertThat(roleOf("updateMemberRole", Long.class, Long.class, HouseholdController.ChangeRoleRequest.class))
                .isEqualTo(HouseholdRole.OWNER);
    }

    private static HouseholdRole roleOf(String method, Class<?>... params) throws Exception {
        RequireHouseholdRole ann = HouseholdController.class
                .getMethod(method, params)
                .getAnnotation(RequireHouseholdRole.class);
        assertThat(ann).as("端点 %s 必须声明 @RequireHouseholdRole", method).isNotNull();
        return ann.value();
    }

    @Test
    @DisplayName("家庭成员变更广播 space-changed，让同屋企在线端刷新成员列表")
    void memberMutationsBroadcastRealtimeEvent() {
        when(roleCacheService.resolveRole(HH, ACTOR)).thenReturn(Optional.of(HouseholdRole.OWNER));
        proxy.removeMember(HH, TARGET);
        proxy.leave(HH);
        proxy.transferOwner(HH, new HouseholdController.TransferOwnerRequest(TARGET));
        org.mockito.Mockito.verify(eventBroker, org.mockito.Mockito.times(3))
                .broadcast(anyLong(), anyString(), any());
    }
}
