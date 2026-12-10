package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.util.PasswordHashUtil;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AuthDomainServiceTest {

    private UserMapper userMapper;
    private HouseholdDomainService householdDomainService;
    private AuthDomainService authDomainService;

    @BeforeAll
    static void initMybatisPlusCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), UserEntity.class);
    }

    @BeforeEach
    void setUp() {
        userMapper = mock(UserMapper.class);
        householdDomainService = mock(HouseholdDomainService.class);
        authDomainService = new AuthDomainService(
                userMapper,
                mock(HouseholdMapper.class),
                mock(HouseholdMemberMapper.class),
                mock(RoomMapper.class),
                mock(FurnitureMapper.class),
                mock(CompartmentMapper.class),
                householdDomainService
        );
    }

    @Test
    void authenticateSupportsPhoneAndLazyUpgradesLegacySha256() {
        UserEntity user = new UserEntity();
        user.setId(1L);
        user.setUsername("demo");
        user.setPhone("13800000001");
        user.setNickname("我");
        user.setAvatarBg("#D46B43");
        user.setStatus((short) 1);
        user.setPasswordHash(PasswordHashUtil.legacySha256("stownest123"));

        when(userMapper.selectOne(any())).thenReturn(user);
        when(userMapper.selectById(1L)).thenReturn(user);
        when(householdDomainService.listUserHouseholds(1L)).thenReturn(List.of(
                new HouseholdSummary(1001L, "我的屋企", HouseholdRole.OWNER, 1)
        ));

        AuthDomainService.AuthenticatedUser auth = authDomainService.authenticate("13800000001", "stownest123");

        assertThat(auth.userId()).isEqualTo(1L);
        assertThat(auth.username()).isEqualTo("demo");
        assertThat(auth.defaultHouseholdId()).isEqualTo(1001L);
        verify(userMapper).update(isNull(), any());
    }

    @Test
    void authenticateThrows403WhenUserIsDisabled() {
        UserEntity user = new UserEntity();
        user.setId(2L);
        user.setUsername("disabledUser");
        user.setStatus((short) 0);
        user.setPasswordHash(PasswordHashUtil.hash("Stownest123"));

        when(userMapper.selectOne(any())).thenReturn(user);

        assertThatThrownBy(() -> authDomainService.authenticate("disabledUser", "Stownest123"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
    }

    @Test
    void loadUserSummaryThrows403WhenUserIsDisabled() {
        UserEntity user = new UserEntity();
        user.setId(2L);
        user.setStatus((short) 0);
        when(userMapper.selectById(2L)).thenReturn(user);

        assertThatThrownBy(() -> authDomainService.loadUserSummary(2L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
    }

    @Test
    void registerRejectsWeakPasswordAndInvalidOrDuplicatePhone() {
        assertThatThrownBy(() -> authDomainService.register("newuser", "12345678", "新用户", null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> authDomainService.register("newuser", "Stownest123", "新用户", "12345"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        when(userMapper.selectCount(any())).thenReturn(1L);
        assertThatThrownBy(() -> authDomainService.register("newuser", "Stownest123", "新用户", "13900001111"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
    }
}
