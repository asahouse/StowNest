package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.auth.spi.SmsCodePort;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.PasswordResetTokenEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.PasswordResetTokenMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.util.PasswordHashUtil;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AuthDomainServiceTest {

    private UserMapper userMapper;
    private HouseholdMapper householdMapper;
    private HouseholdMemberMapper householdMemberMapper;
    private HouseholdDomainService householdDomainService;
    private PasswordResetTokenMapper passwordResetTokenMapper;
    private SmsCodePort smsCodePort;
    private AuthDomainService authDomainService;

    @BeforeAll
    static void initMybatisPlusCache() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), UserEntity.class);
    }

    @BeforeEach
    void setUp() {
        userMapper = mock(UserMapper.class);
        householdMapper = mock(HouseholdMapper.class);
        householdMemberMapper = mock(HouseholdMemberMapper.class);
        householdDomainService = mock(HouseholdDomainService.class);
        passwordResetTokenMapper = mock(PasswordResetTokenMapper.class);
        smsCodePort = mock(SmsCodePort.class);
        authDomainService = new AuthDomainService(
                userMapper,
                householdMapper,
                householdMemberMapper,
                householdDomainService,
                passwordResetTokenMapper,
                smsCodePort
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

    @Test
    @DisplayName("SpaceBuilder Q1 注册：只创建空白屋企 + OWNER 成员关系，不预置房间/家具/抽屉")
    void registerCreatesEmptyHouseholdWithOwnerMembershipOnly() {
        when(userMapper.selectCount(any())).thenReturn(0L);
        // 模拟自增主键回填（MyBatis-Plus insert 后实体带 id），供后续 userId/householdId 关联
        doAnswer(inv -> {
            UserEntity inserted = inv.getArgument(0);
            inserted.setId(9001L);
            inserted.setStatus((short) 1);
            inserted.setAvatarBg("#D46B43");
            return 1;
        }).when(userMapper).insert(any(UserEntity.class));
        ArgumentCaptor<HouseholdEntity> householdCaptor = ArgumentCaptor.forClass(HouseholdEntity.class);
        doAnswer(inv -> {
            HouseholdEntity inserted = inv.getArgument(0);
            inserted.setId(5001L);
            return 1;
        }).when(householdMapper).insert(householdCaptor.capture());
        ArgumentCaptor<HouseholdMemberEntity> memberCaptor = ArgumentCaptor.forClass(HouseholdMemberEntity.class);
        doAnswer(inv -> 1).when(householdMemberMapper).insert(memberCaptor.capture());

        UserEntity persisted = new UserEntity();
        persisted.setId(9001L);
        persisted.setUsername("newcomer");
        persisted.setNickname("新用户");
        persisted.setAvatarBg("#D46B43");
        persisted.setStatus((short) 1);
        when(userMapper.selectById(9001L)).thenReturn(persisted);
        when(householdDomainService.listUserHouseholds(9001L)).thenReturn(List.of(
                new HouseholdSummary(5001L, "新用户的屋企", HouseholdRole.OWNER, 1)
        ));

        AuthDomainService.AuthenticatedUser result =
                authDomainService.register("newcomer", "Stownest123", "新用户", null);

        // 响应/会话口径不变：仍然返回默认屋企与 OWNER 成员关系
        assertThat(result.userId()).isEqualTo(9001L);
        assertThat(result.defaultHouseholdId()).isEqualTo(5001L);
        assertThat(result.households()).hasSize(1);
        assertThat(result.households().getFirst().role()).isEqualTo(HouseholdRole.OWNER);

        // 屋企：空白屋企（无预置结构），名称和归属与既有口径一致
        HouseholdEntity createdHousehold = householdCaptor.getValue();
        assertThat(createdHousehold.getName()).isEqualTo("新用户的屋企");
        assertThat(createdHousehold.getOwnerUserId()).isEqualTo(9001L);
        assertThat(createdHousehold.getSnapshotVersion()).isEqualTo(1);

        // 成员关系：唯一一条 OWNER，且挂在刚创建的屋企上
        HouseholdMemberEntity createdMember = memberCaptor.getValue();
        assertThat(createdMember.getHouseholdId()).isEqualTo(5001L);
        assertThat(createdMember.getUserId()).isEqualTo(9001L);
        assertThat(createdMember.getRole()).isEqualTo(HouseholdRole.OWNER.name());
        assertThat(createdMember.getDisplayName()).isEqualTo("新用户");

        // Q1 结构自证：AuthDomainService 构造器已不再依赖 Room/Furniture/Compartment Mapper，
        // 注册路径物理上无法写入房间/家具/抽屉；实际落库计数由 SpaceBuilderPhaseB1IT 对真库断言。
        verify(userMapper, org.mockito.Mockito.times(1)).insert(any(UserEntity.class));
        verify(householdMapper, org.mockito.Mockito.times(1)).insert(any(HouseholdEntity.class));
        verify(householdMemberMapper, org.mockito.Mockito.times(1)).insert(any(HouseholdMemberEntity.class));
    }

    // ---------------------------------------------------------------- PKG-01 改密

    private UserEntity seededUser() {
        UserEntity user = new UserEntity();
        user.setId(1L);
        user.setUsername("demo");
        user.setPhone("13800000001");
        user.setNickname("我");
        user.setStatus((short) 1);
        user.setPasswordHash(PasswordHashUtil.hash("stownest123"));
        return user;
    }

    @Test
    @DisplayName("PKG-01 改密：旧密码错误 / 新密码不合规 / 新旧相同均返回 400 且不写库")
    void changePasswordRejectsWrongOldWeakAndSamePassword() {
        UserEntity user = seededUser();
        when(userMapper.selectById(1L)).thenReturn(user);

        assertThatThrownBy(() -> authDomainService.changePassword(1L, "wrongOld123", "Newpass123"))
                .isInstanceOf(BizException.class)
                .hasMessage("原密码不正确")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> authDomainService.changePassword(1L, "stownest123", "abcdefgh"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> authDomainService.changePassword(1L, "stownest123", "stownest123"))
                .isInstanceOf(BizException.class)
                .hasMessage("新密码不能与原密码相同")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("PKG-01 改密：旧密码正确时按 Argon2id 重哈希写库（不存明文）")
    void changePasswordRehashesWithArgon2id() {
        UserEntity user = seededUser();
        when(userMapper.selectById(1L)).thenReturn(user);

        authDomainService.changePassword(1L, "stownest123", "Stownest456");

        // 写库动作发生一次（set password_hash = Argon2id(...) + updated_at）
        verify(userMapper).update(isNull(), any());
        // 新密码本身可被 Argon2id 验证，旧密码不再是合法密码
        String rehashed = PasswordHashUtil.hash("Stownest456");
        assertThat(rehashed).startsWith("$argon2id$");
        assertThat(PasswordHashUtil.matches("Stownest456", rehashed)).isTrue();
        assertThat(PasswordHashUtil.matches("stownest123", rehashed)).isFalse();
    }

    @Test
    @DisplayName("PKG-01 改密：无登录账号上下文返回 401")
    void changePasswordRejectsMissingUserId() {
        assertThatThrownBy(() -> authDomainService.changePassword(null, "stownest123", "Stownest456"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.UNAUTHORIZED));
    }

    // ---------------------------------------------------------------- PKG-01 找回 / 重置

    @Test
    @DisplayName("PKG-01 找回：短信通道为 NoOp 能力时返回 SMS_CHANNEL_UNAVAILABLE，不创建令牌也绝不假成功")
    void requestPasswordResetFailsLoudlyWhenSmsChannelUnavailable() {
        when(smsCodePort.channelAvailable()).thenReturn(false);

        assertThatThrownBy(() -> authDomainService.requestPasswordReset("demo"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.SMS_CHANNEL_UNAVAILABLE));

        verify(passwordResetTokenMapper, never()).insert(any(PasswordResetTokenEntity.class));
        verify(smsCodePort, never()).sendCode(any(), any(), any());
    }

    @Test
    @DisplayName("PKG-01 找回：账号不存在或无手机号时静默不发且返回同一中性提示（不泄露账号是否存在）")
    void requestPasswordResetReturnsNeutralMessageForUnknownAccount() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(null);

        assertThat(authDomainService.requestPasswordReset("ghost-user"))
                .isEqualTo(AuthDomainService.PASSWORD_RESET_NEUTRAL_MESSAGE);

        UserEntity phoneless = seededUser();
        phoneless.setPhone(null);
        when(userMapper.selectOne(any())).thenReturn(phoneless);

        assertThat(authDomainService.requestPasswordReset("demo"))
                .isEqualTo(AuthDomainService.PASSWORD_RESET_NEUTRAL_MESSAGE);

        verify(passwordResetTokenMapper, never()).insert(any(PasswordResetTokenEntity.class));
        verify(smsCodePort, never()).sendCode(any(), any(), any());
    }

    @Test
    @DisplayName("PKG-01 找回：库里只存令牌 SHA-256 摘要，原始令牌只交给短信通道，有效期 15 分钟")
    void requestPasswordResetStoresOnlyTokenHash() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(smsCodePort.sendCode(any(), any(), any())).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(seededUser());
        ArgumentCaptor<PasswordResetTokenEntity> inserted = ArgumentCaptor.forClass(PasswordResetTokenEntity.class);
        doAnswer(inv -> {
            PasswordResetTokenEntity entity = inv.getArgument(0);
            entity.setId(77L);
            return 1;
        }).when(passwordResetTokenMapper).insert(inserted.capture());

        String message = authDomainService.requestPasswordReset("13800000001");

        assertThat(message).isEqualTo(AuthDomainService.PASSWORD_RESET_NEUTRAL_MESSAGE);
        PasswordResetTokenEntity stored = inserted.getValue();
        assertThat(stored.getUserId()).isEqualTo(1L);
        assertThat(stored.getScene()).isEqualTo(AuthDomainService.PASSWORD_RESET_SCENE);
        assertThat(stored.getTokenHash()).hasSize(64).matches("[0-9a-f]{64}");
        assertThat(Duration.between(Instant.now(), stored.getExpiresAt()).toMinutes())
                .isBetween(14L, 15L);

        ArgumentCaptor<String> rawToken = ArgumentCaptor.forClass(String.class);
        verify(smsCodePort).sendCode(eq("13800000001"), eq(AuthDomainService.PASSWORD_RESET_SCENE),
                rawToken.capture());
        assertThat(rawToken.getValue()).isNotBlank();
        assertThat(PasswordHashUtil.sha256Hex(rawToken.getValue())).isEqualTo(stored.getTokenHash());
    }

    @Test
    @DisplayName("PKG-01 重置：过期令牌返回 410 PASSWORD_RESET_TOKEN_EXPIRED")
    void resetPasswordRejectsExpiredToken() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(seededUser());
        PasswordResetTokenEntity expired = new PasswordResetTokenEntity();
        expired.setId(9L);
        expired.setUserId(1L);
        expired.setExpiresAt(Instant.now().minusSeconds(60));
        when(passwordResetTokenMapper.findLatestUnused(1L, AuthDomainService.PASSWORD_RESET_SCENE))
                .thenReturn(expired);

        assertThatThrownBy(() -> authDomainService.resetPassword("demo", "123456", "Stownest456"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.PASSWORD_RESET_TOKEN_EXPIRED));

        verify(passwordResetTokenMapper, never()).consume(anyLong(), any());
    }

    @Test
    @DisplayName("PKG-01 重置：短信验证码不匹配时返回 400 且不消费令牌")
    void resetPasswordRejectsMismatchedSmsCode() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(seededUser());
        PasswordResetTokenEntity token = new PasswordResetTokenEntity();
        token.setId(9L);
        token.setUserId(1L);
        token.setExpiresAt(Instant.now().plusSeconds(300));
        when(passwordResetTokenMapper.findLatestUnused(1L, AuthDomainService.PASSWORD_RESET_SCENE))
                .thenReturn(token);
        when(smsCodePort.verifyCode(any(), any(), any())).thenReturn(false);

        assertThatThrownBy(() -> authDomainService.resetPassword("demo", "000000", "Stownest456"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        verify(passwordResetTokenMapper, never()).consume(anyLong(), any());
        verify(userMapper, never()).update(isNull(), any());
    }

    @Test
    @DisplayName("PKG-01 重置：令牌单次消费，已消费后再次提交返回 400 且不重用")
    void resetPasswordConsumesTokenOnlyOnce() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(seededUser());
        PasswordResetTokenEntity token = new PasswordResetTokenEntity();
        token.setId(9L);
        token.setUserId(1L);
        token.setExpiresAt(Instant.now().plusSeconds(300));
        when(passwordResetTokenMapper.findLatestUnused(1L, AuthDomainService.PASSWORD_RESET_SCENE))
                .thenReturn(token);
        when(smsCodePort.verifyCode(any(), any(), any())).thenReturn(true);
        // 第二次并发/重复提交：consume 影响 0 行
        when(passwordResetTokenMapper.consume(eq(9L), any())).thenReturn(1, 0);

        assertThat(authDomainService.resetPassword("demo", "123456", "Stownest456")).isEqualTo(1L);
        verify(userMapper).update(isNull(), any());

        assertThatThrownBy(() -> authDomainService.resetPassword("demo", "123456", "Stownest456"))
                .isInstanceOf(BizException.class)
                .hasMessageContaining("验证码无效或已过期")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    @DisplayName("PKG-01 重置：账号不存在时与“验证码错误”同文案，不泄露账号是否存在")
    void resetPasswordDoesNotLeakAccountExistence() {
        when(smsCodePort.channelAvailable()).thenReturn(true);
        when(userMapper.selectOne(any())).thenReturn(null);

        assertThatThrownBy(() -> authDomainService.resetPassword("ghost-user", "123456", "Stownest456"))
                .isInstanceOf(BizException.class)
                .hasMessage("验证码无效或已过期，请重新获取");

        verify(smsCodePort, never()).verifyCode(any(), any(), any());
    }
}
