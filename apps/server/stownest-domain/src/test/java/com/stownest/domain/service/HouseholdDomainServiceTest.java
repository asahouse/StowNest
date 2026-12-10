package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.UserMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class HouseholdDomainServiceTest {

    private HouseholdMapper householdMapper;
    private HouseholdMemberMapper householdMemberMapper;
    private HouseholdInviteMapper householdInviteMapper;
    private UserMapper userMapper;
    private HouseholdRoleCacheService roleCacheService;
    private HouseholdDomainService service;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, HouseholdInviteEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
    }

    @BeforeEach
    void setUp() {
        householdMapper = mock(HouseholdMapper.class);
        householdMemberMapper = mock(HouseholdMemberMapper.class);
        householdInviteMapper = mock(HouseholdInviteMapper.class);
        userMapper = mock(UserMapper.class);
        roleCacheService = mock(HouseholdRoleCacheService.class);
        service = new HouseholdDomainService(
                householdMapper,
                householdMemberMapper,
                householdInviteMapper,
                userMapper,
                roleCacheService
        );
    }

    @AfterEach
    void tearDown() {
        HouseholdContext.clear();
    }

    @Test
    void adminCannotCreateAdminOrOwnerInviteButCanCreateMemberAndViewer() {
        HouseholdContext.set(2L, 1001L, HouseholdRole.ADMIN);

        assertThatThrownBy(() -> service.createInvite(1001L, 2L, HouseholdRole.ADMIN))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        assertThatThrownBy(() -> service.createInvite(1001L, 2L, HouseholdRole.OWNER))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        HouseholdInviteEntity memberInvite = service.createInvite(1001L, 2L, HouseholdRole.MEMBER);
        assertThat(memberInvite.getDefaultRole()).isEqualTo("MEMBER");

        HouseholdInviteEntity viewerInvite = service.createInvite(1001L, 2L, HouseholdRole.VIEWER);
        assertThat(viewerInvite.getDefaultRole()).isEqualTo("VIEWER");
    }

    @Test
    void ownerCanCreateAdminInviteButCannotCreateOwnerInvite() {
        HouseholdContext.set(1L, 1001L, HouseholdRole.OWNER);

        HouseholdInviteEntity adminInvite = service.createInvite(1001L, 1L, HouseholdRole.ADMIN);
        assertThat(adminInvite.getDefaultRole()).isEqualTo("ADMIN");

        assertThatThrownBy(() -> service.createInvite(1001L, 1L, HouseholdRole.OWNER))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    void joinByInviteCodeIsIdempotentForExistingMemberAndAtomicUnderConcurrency() {
        HouseholdInviteEntity invite = new HouseholdInviteEntity();
        invite.setId(55L);
        invite.setHouseholdId(1001L);
        invite.setInviteCode("ABC123");
        invite.setDefaultRole("MEMBER");
        invite.setExpiresAt(Instant.now().plus(3, ChronoUnit.DAYS));
        invite.setMaxUses(1);
        invite.setUsedCount(0);

        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(1001L);
        hh.setName("我的屋企");
        hh.setSnapshotVersion(12);

        when(householdInviteMapper.selectOne(any())).thenReturn(invite);
        when(householdMapper.selectById(1001L)).thenReturn(hh);

        HouseholdMemberEntity existing = new HouseholdMemberEntity();
        existing.setHouseholdId(1001L);
        existing.setUserId(3L);
        existing.setRole("MEMBER");
        when(householdMemberMapper.selectOne(any())).thenReturn(existing);

        HouseholdSummary idempotent = service.joinByInviteCode(3L, "abc123");
        assertThat(idempotent.householdId()).isEqualTo(1001L);
        assertThat(idempotent.role()).isEqualTo(HouseholdRole.MEMBER);
        verify(householdInviteMapper, never()).incrementUsedCountIfAvailable(any());

        // 新用户加入但并发抢占失败（atomic UPDATE 返回 0）
        when(householdMemberMapper.selectOne(any())).thenReturn(null);
        when(householdInviteMapper.incrementUsedCountIfAvailable(55L)).thenReturn(0);

        assertThatThrownBy(() -> service.joinByInviteCode(4L, "ABC123"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(householdMemberMapper, never()).insert(any(HouseholdMemberEntity.class));

        // 并发抢占成功（atomic UPDATE 返回 1）
        when(householdInviteMapper.incrementUsedCountIfAvailable(55L)).thenReturn(1);
        UserEntity user = new UserEntity();
        user.setId(4L);
        user.setNickname("妹妹");
        when(userMapper.selectById(4L)).thenReturn(user);

        HouseholdSummary joined = service.joinByInviteCode(4L, "ABC123");
        assertThat(joined.role()).isEqualTo(HouseholdRole.MEMBER);
        verify(householdMemberMapper).insert(any(HouseholdMemberEntity.class));
        verify(roleCacheService).evict(1001L, 4L);
    }
}
