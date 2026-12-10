package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.HouseholdDtos.HouseholdInviteView;
import com.stownest.domain.dto.HouseholdDtos.HouseholdMemberView;
import com.stownest.domain.dto.HouseholdDtos.MemberRemovalResult;
import com.stownest.domain.dto.HouseholdDtos.MembershipExitResult;
import com.stownest.domain.dto.HouseholdDtos.OwnershipTransferResult;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.UserMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PKG-02 家庭管理（成员 / 邀请码生命周期 / 转让 / 解散）领域服务单测：
 * 权限矩阵、OWNER 保护、最后一名 OWNER 退出拒绝、confirmName 校验、撤销幂等、审计落库。
 */
class HouseholdManagementTest {

    private static final long HH = 1001L;
    private static final String HOUSEHOLD_NAME = "我的屋企";

    private HouseholdMapper householdMapper;
    private HouseholdMemberMapper memberMapper;
    private HouseholdInviteMapper inviteMapper;
    private UserMapper userMapper;
    private ActivityLogMapper activityLogMapper;
    private HouseholdRoleCacheService roleCacheService;
    private SpaceDomainService spaceDomainService;
    private HouseholdDomainService service;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, HouseholdEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdInviteEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
        TableInfoHelper.initTableInfo(assistant, ActivityLogEntity.class);
        TableInfoHelper.initTableInfo(assistant, UserEntity.class);
    }

    @BeforeEach
    void setUp() {
        householdMapper = mock(HouseholdMapper.class);
        memberMapper = mock(HouseholdMemberMapper.class);
        inviteMapper = mock(HouseholdInviteMapper.class);
        userMapper = mock(UserMapper.class);
        activityLogMapper = mock(ActivityLogMapper.class);
        roleCacheService = mock(HouseholdRoleCacheService.class);
        spaceDomainService = mock(SpaceDomainService.class);
        service = new HouseholdDomainService(
                householdMapper, memberMapper, inviteMapper, userMapper,
                activityLogMapper, roleCacheService, spaceDomainService
        );
        when(spaceDomainService.bumpSnapshotVersion(anyLong())).thenReturn(13);
        when(userMapper.selectById(anyLong())).thenAnswer(inv -> user(((Long) inv.getArgument(0)), "成员" + inv.getArgument(0)));
    }

    @AfterEach
    void tearDown() {
        HouseholdContext.clear();
    }

    private static UserEntity user(Long id, String nickname) {
        UserEntity u = new UserEntity();
        u.setId(id);
        u.setUsername("u" + id);
        u.setNickname(nickname);
        u.setAvatarBg("#D46B43");
        return u;
    }

    private static HouseholdMemberEntity member(Long userId, String role, String displayName) {
        HouseholdMemberEntity m = new HouseholdMemberEntity();
        m.setHouseholdId(HH);
        m.setUserId(userId);
        m.setRole(role);
        m.setDisplayName(displayName);
        m.setJoinedAt(Instant.now().minus(5, ChronoUnit.DAYS));
        return m;
    }

    private static HouseholdEntity household(Long ownerUserId) {
        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(HH);
        hh.setName(HOUSEHOLD_NAME);
        hh.setOwnerUserId(ownerUserId);
        hh.setSnapshotVersion(12);
        return hh;
    }

    // ---------------------------------------------------------------- 成员列表

    @Test
    @DisplayName("成员列表返回中文角色、加入时间与头像底色，VIEWER 亦可读")
    void listMembersReturnsRoleJoinedAtAndAvatar() {
        when(memberMapper.selectList(any())).thenReturn(List.of(
                member(1L, "OWNER", "我"),
                member(3L, "VIEWER", "爸爸")
        ));
        when(userMapper.selectByIds(any())).thenReturn(List.of(user(1L, "我"), user(3L, "爸爸")));

        List<HouseholdMemberView> members = service.listMembers(HH);

        assertThat(members).hasSize(2);
        assertThat(members.get(0).role()).isEqualTo("OWNER");
        assertThat(members.get(0).displayName()).isEqualTo("我");
        assertThat(members.get(0).initials()).isEqualTo("我");
        assertThat(members.get(0).avatarBg()).isEqualTo("#D46B43");
        assertThat(members.get(0).joinedAt()).isNotNull();
        assertThat(members.get(1).role()).isEqualTo("VIEWER");
    }

    // ---------------------------------------------------------------- 移除成员

    @Test
    @DisplayName("移除成员：VIEWER/MEMBER 越权 403，ADMIN 可移除非 OWNER，且写 member_remove 审计并递增快照")
    void removeMemberEnforcesAdminAndAudits() {
        when(memberMapper.findRole(HH, 3L)).thenReturn("MEMBER");
        assertThatThrownBy(() -> service.removeMember(HH, 3L, 4L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        verify(memberMapper, never()).deleteMember(anyLong(), anyLong());

        when(memberMapper.findRole(HH, 2L)).thenReturn("ADMIN");
        when(memberMapper.selectOne(any())).thenReturn(member(4L, "VIEWER", "外婆"));

        MemberRemovalResult result = service.removeMember(HH, 2L, 4L);

        assertThat(result.removedUserId()).isEqualTo(4L);
        assertThat(result.snapshotVersion()).isEqualTo(13);
        verify(memberMapper).deleteMember(HH, 4L);
        verify(roleCacheService).evict(HH, 4L);
        ArgumentCaptor<ActivityLogEntity> captor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper).insert(captor.capture());
        assertThat(captor.getValue().getActionType()).isEqualTo(HouseholdDomainService.AUDIT_MEMBER_REMOVE);
        assertThat(captor.getValue().getLocationLabel()).isEqualTo("家庭管理 · 成员");
    }

    @Test
    @DisplayName("OWNER 永不可被移除（含 OWNER 自己尝试移除 OWNER），也不能移除自己")
    void ownerCanNeverBeRemovedAndSelfRemovalRejected() {
        when(memberMapper.findRole(HH, 1L)).thenReturn("OWNER");
        when(memberMapper.findRole(HH, 2L)).thenReturn("ADMIN");

        when(memberMapper.selectOne(any())).thenReturn(member(2L, "OWNER", "妈妈"));
        assertThatThrownBy(() -> service.removeMember(HH, 1L, 2L))
                .as("OWNER 目标不可被移除")
                .isInstanceOf(BizException.class)
                .hasMessageContaining("屋主不可被移除")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        assertThatThrownBy(() -> service.removeMember(HH, 2L, 2L))
                .as("移除自己必须走 leave")
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        verify(memberMapper, never()).deleteMember(anyLong(), anyLong());
    }

    // ---------------------------------------------------------------- 退出屋企

    @Test
    @DisplayName("退出屋企：最后一名 OWNER 409 明确中文提示；其余角色可直接退出并写 member_leave 审计")
    void leaveHouseholdBlocksSoleOwnerAndAllowsOthers() {
        when(memberMapper.selectMemberForUpdate(HH, 1L)).thenReturn(member(1L, "OWNER", "我"));
        when(memberMapper.countByRole(HH, "OWNER")).thenReturn(1);

        assertThatThrownBy(() -> service.leaveHousehold(HH, 1L))
                .isInstanceOf(BizException.class)
                .hasMessageContaining("请先转让屋企或解散")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
        verify(memberMapper, never()).deleteMember(anyLong(), anyLong());

        when(memberMapper.selectMemberForUpdate(HH, 6L)).thenReturn(member(6L, "ADMIN", "爸爸"));
        MembershipExitResult exit = service.leaveHousehold(HH, 6L);

        assertThat(exit.userId()).isEqualTo(6L);
        assertThat(exit.snapshotVersion()).isEqualTo(13);
        verify(memberMapper).deleteMember(HH, 6L);
        verify(roleCacheService).evict(HH, 6L);
        ArgumentCaptor<ActivityLogEntity> captor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper).insert(captor.capture());
        assertThat(captor.getValue().getActionType()).isEqualTo(HouseholdDomainService.AUDIT_MEMBER_LEAVE);
    }

    @Test
    @DisplayName("退出屋企：非成员 403；多名 OWNER 时不在最后一位的 OWNER 可退出")
    void leaveHouseholdRejectsNonMemberButAllowsNonLastOwner() {
        when(memberMapper.selectMemberForUpdate(HH, 9L)).thenReturn(null);
        assertThatThrownBy(() -> service.leaveHousehold(HH, 9L))
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        when(memberMapper.selectMemberForUpdate(HH, 5L)).thenReturn(member(5L, "OWNER", "奶奶"));
        when(memberMapper.countByRole(HH, "OWNER")).thenReturn(2);
        assertThat(service.leaveHousehold(HH, 5L).userId()).isEqualTo(5L);
        verify(memberMapper).deleteMember(HH, 5L);
    }

    // ---------------------------------------------------------------- 转让屋主

    @Test
    @DisplayName("转让屋主：同事务替换 owner_user_id 并互换角色，双端缓存驱逐")
    void transferOwnershipSwapsOwnerAtomically() {
        when(householdMapper.selectById(HH)).thenReturn(household(1L));
        when(memberMapper.selectMemberForUpdate(HH, 3L)).thenReturn(member(3L, "MEMBER", "爸爸"));
        when(memberMapper.selectMemberForUpdate(HH, 1L)).thenReturn(member(1L, "OWNER", "我"));
        when(householdMapper.updateOwnerUserId(HH, 3L)).thenReturn(1);

        OwnershipTransferResult result = service.transferOwnership(HH, 1L, 3L);

        assertThat(result.newOwnerUserId()).isEqualTo(3L);
        assertThat(result.previousOwnerUserId()).isEqualTo(1L);
        ArgumentCaptor<HouseholdMemberEntity> captor = ArgumentCaptor.forClass(HouseholdMemberEntity.class);
        verify(memberMapper, org.mockito.Mockito.times(2)).updateById(captor.capture());
        assertThat(captor.getAllValues()).extracting(HouseholdMemberEntity::getUserId)
                .containsExactly(3L, 1L);
        assertThat(captor.getAllValues()).extracting(HouseholdMemberEntity::getRole)
                .containsExactly("OWNER", "ADMIN");
        verify(roleCacheService).evict(HH, 3L);
        verify(roleCacheService).evict(HH, 1L);
        ArgumentCaptor<ActivityLogEntity> logCaptor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper).insert(logCaptor.capture());
        assertThat(logCaptor.getValue().getActionType()).isEqualTo(HouseholdDomainService.AUDIT_OWNER_TRANSFER);
    }

    @Test
    @DisplayName("转让屋主：非当前 OWNER 403、目标非成员 404、目标即自己 400，且不产生任何写入")
    void transferOwnershipRejectionsAreSideEffectFree() {
        when(householdMapper.selectById(HH)).thenReturn(household(1L));

        assertThatThrownBy(() -> service.transferOwnership(HH, 2L, 3L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        when(memberMapper.selectMemberForUpdate(HH, 44L)).thenReturn(null);
        assertThatThrownBy(() -> service.transferOwnership(HH, 1L, 44L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));

        assertThatThrownBy(() -> service.transferOwnership(HH, 1L, 1L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        verify(householdMapper, never()).updateOwnerUserId(anyLong(), anyLong());
        verify(memberMapper, never()).updateById(any(HouseholdMemberEntity.class));
    }

    // ---------------------------------------------------------------- 解散屋企

    @Test
    @DisplayName("解散屋企：confirmName 不一致 400、非 OWNER 403，一致时先写 household_dissolve 审计再删除")
    void dissolveHouseholdRequiresExactNameAndOwner() {
        when(householdMapper.selectById(HH)).thenReturn(household(1L));

        assertThatThrownBy(() -> service.dissolveHousehold(HH, 2L, HOUSEHOLD_NAME))
                .as("非屋主不可解散")
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        assertThatThrownBy(() -> service.dissolveHousehold(HH, 1L, "我的家"))
                .as("名称不一致必须 400")
                .isInstanceOf(BizException.class)
                .hasMessageContaining("屋企名称不一致")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(householdMapper, never()).deleteById(anyLong());

        when(memberMapper.selectList(any())).thenReturn(List.of(
                member(1L, "OWNER", "我"), member(2L, "ADMIN", "妈妈")));
        service.dissolveHousehold(HH, 1L, "  " + HOUSEHOLD_NAME + "  ");

        ArgumentCaptor<ActivityLogEntity> captor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper).insert(captor.capture());
        assertThat(captor.getValue().getActionType()).isEqualTo(HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE);
        // V7：解散行写入时双写 household_ref_id，删除 households 后只有它还能指向原屋企。
        assertThat(captor.getValue().getHouseholdId()).isEqualTo(HH);
        assertThat(captor.getValue().getHouseholdRefId()).isEqualTo(HH);
        org.mockito.InOrder inOrder = org.mockito.Mockito.inOrder(activityLogMapper, householdMapper);
        inOrder.verify(activityLogMapper).insert(any(ActivityLogEntity.class));
        inOrder.verify(householdMapper).deleteById(HH);
        assertThat(captor.getValue().getLocationLabel()).isEqualTo("家庭管理 · 屋企设置");
        verify(householdMapper).deleteById(HH);
        verify(roleCacheService).evict(HH, 1L);
        verify(roleCacheService).evict(HH, 2L);
    }

    // ---------------------------------------------------------------- 邀请码

    @Test
    @DisplayName("邀请码列表带 revoked/expired 状态位与剩余次数信息")
    void listInvitesExposesRevokedAndExpiredFlags() {
        HouseholdInviteEntity active = new HouseholdInviteEntity();
        active.setId(1L);
        active.setHouseholdId(HH);
        active.setInviteCode("ABC123");
        active.setDefaultRole("MEMBER");
        active.setExpiresAt(Instant.now().plus(7, ChronoUnit.DAYS));
        active.setMaxUses(10);
        active.setUsedCount(2);
        active.setCreatedBy(1L);
        active.setCreatedAt(Instant.now());

        HouseholdInviteEntity revoked = new HouseholdInviteEntity();
        revoked.setId(2L);
        revoked.setHouseholdId(HH);
        revoked.setInviteCode("OLD999");
        revoked.setDefaultRole("VIEWER");
        revoked.setExpiresAt(Instant.now().minus(1, ChronoUnit.DAYS));
        revoked.setMaxUses(3);
        revoked.setUsedCount(3);
        revoked.setCreatedBy(2L);
        revoked.setRevokedAt(Instant.now());
        revoked.setCreatedAt(Instant.now().minus(9, ChronoUnit.DAYS));

        when(inviteMapper.selectList(any())).thenReturn(List.of(active, revoked));

        List<HouseholdInviteView> views = service.listInvites(HH);

        assertThat(views).hasSize(2);
        assertThat(views.get(0).revoked()).isFalse();
        assertThat(views.get(0).expired()).isFalse();
        assertThat(views.get(0).maxUses()).isEqualTo(10);
        assertThat(views.get(0).usedCount()).isEqualTo(2);
        assertThat(views.get(1).revoked()).isTrue();
        assertThat(views.get(1).expired()).isTrue();
    }

    @Test
    @DisplayName("撤销邀请码：已撤销/已过期幂等成功；ADMIN 可撤销他人邀请码；VIEWER 403；跨屋企 404")
    void revokeInviteIsIdempotentAndRoleGuarded() {
        HouseholdInviteEntity invite = new HouseholdInviteEntity();
        invite.setId(77L);
        invite.setHouseholdId(HH);
        invite.setInviteCode("XYZ789");
        invite.setDefaultRole("MEMBER");
        invite.setExpiresAt(Instant.now().plus(1, ChronoUnit.DAYS));
        invite.setMaxUses(5);
        invite.setUsedCount(0);
        invite.setCreatedBy(1L);
        when(inviteMapper.selectById(77L)).thenReturn(invite);
        when(memberMapper.findRole(HH, 2L)).thenReturn("ADMIN");
        when(memberMapper.findRole(HH, 3L)).thenReturn("VIEWER");

        HouseholdInviteView revokedView = service.revokeInvite(HH, 77L, 2L);
        assertThat(revokedView.revoked()).isTrue();
        verify(inviteMapper).revokeIfActive(77L);

        // 幂等：再次撤销仍返回 revoked=true，且不再触发 UPDATE
        org.mockito.Mockito.clearInvocations(inviteMapper);
        HouseholdInviteView again = service.revokeInvite(HH, 77L, 2L);
        assertThat(again.revoked()).isTrue();
        verify(inviteMapper, never()).revokeIfActive(anyLong());

        assertThatThrownBy(() -> service.revokeInvite(HH, 77L, 3L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        assertThatThrownBy(() -> service.revokeInvite(2002L, 77L, 2L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    @DisplayName("邀请码创建者即使不是 ADMIN 也可撤销自己的邀请码")
    void inviteCreatorMayRevokeOwnInvite() {
        HouseholdInviteEntity invite = new HouseholdInviteEntity();
        invite.setId(88L);
        invite.setHouseholdId(HH);
        invite.setInviteCode("CRE888");
        invite.setExpiresAt(Instant.now().plus(1, ChronoUnit.DAYS));
        invite.setMaxUses(2);
        invite.setUsedCount(0);
        invite.setCreatedBy(6L);
        when(inviteMapper.selectById(88L)).thenReturn(invite);
        when(memberMapper.findRole(HH, 6L)).thenReturn("MEMBER");

        assertThat(service.revokeInvite(HH, 88L, 6L).revoked()).isTrue();
        verify(inviteMapper).revokeIfActive(88L);
    }

    @Test
    @DisplayName("撤销后不可再兑换：返回 409 且不插入成员")
    void revokedInviteCannotBeRedeemed() {
        HouseholdInviteEntity invite = new HouseholdInviteEntity();
        invite.setId(99L);
        invite.setHouseholdId(HH);
        invite.setInviteCode("REV999");
        invite.setDefaultRole("MEMBER");
        invite.setExpiresAt(Instant.now().plus(1, ChronoUnit.DAYS));
        invite.setMaxUses(5);
        invite.setUsedCount(0);
        invite.setRevokedAt(Instant.now());
        when(inviteMapper.selectByCodeForUpdate("REV999")).thenReturn(invite);
        when(householdMapper.selectById(HH)).thenReturn(household(1L));
        when(memberMapper.selectOne(any())).thenReturn(null);

        assertThatThrownBy(() -> service.joinByInviteCode(8L, "rev999"))
                .isInstanceOf(BizException.class)
                .hasMessageContaining("已被撤销")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        verify(memberMapper, never()).insert(any(HouseholdMemberEntity.class));
        verify(inviteMapper, never()).incrementUsedCountIfAvailable(anyLong());
        verify(activityLogMapper, never()).insert(any(ActivityLogEntity.class));
    }

    @Test
    @DisplayName("审计只写固定枚举与固定地点文案，绝不拼接用户输入到 action_type")
    void auditUsesBoundedEnumsOnly() {
        when(memberMapper.findRole(HH, 2L)).thenReturn("ADMIN");
        when(memberMapper.selectOne(any())).thenReturn(member(4L, "MEMBER", "外婆"));
        service.removeMember(HH, 2L, 4L);

        ArgumentCaptor<ActivityLogEntity> captor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper).insert(captor.capture());
        ActivityLogEntity log = captor.getValue();
        assertThat(log.getActionType()).isIn(
                HouseholdDomainService.AUDIT_MEMBER_REMOVE,
                HouseholdDomainService.AUDIT_MEMBER_LEAVE,
                HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE,
                HouseholdDomainService.AUDIT_INVITE_REDEEM,
                HouseholdDomainService.AUDIT_OWNER_TRANSFER
        );
        assertThat(log.getLocationLabel()).isIn("家庭管理 · 成员", "家庭管理 · 邀请码", "家庭管理 · 屋企设置");
        assertThat(log.getSummary()).doesNotContain("action_type");
        verify(householdMapper, never()).updateOwnerUserId(eq(HH), anyLong());
    }
}
