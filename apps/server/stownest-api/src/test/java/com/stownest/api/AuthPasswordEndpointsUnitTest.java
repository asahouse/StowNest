package com.stownest.api;

import cn.dev33.satoken.context.mock.SaTokenContextMockUtil;
import cn.dev33.satoken.exception.NotLoginException;
import cn.dev33.satoken.stp.StpUtil;
import com.stownest.api.controller.AuthController;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import com.stownest.domain.service.AuthDomainService;
import com.stownest.domain.service.AuthDomainService.AuthenticatedUser;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PKG-01 密码改密 / 找回 / 重置的 Controller 契约单元测试。
 *
 * <p>使用 Sa-Token 官方 {@link SaTokenContextMockUtil} 提供登录上下文，覆盖成功与
 * 401（未登录）/400（参数或旧密码错误）/429（限流）/501-503（短信通道未开通）分支。
 */
class AuthPasswordEndpointsUnitTest {

    private AuthDomainService authDomainService;
    private RedisRateLimitService rateLimitService;
    private HttpServletRequest request;
    private AuthController controller;

    @BeforeEach
    void setUp() {
        authDomainService = mock(AuthDomainService.class);
        rateLimitService = mock(RedisRateLimitService.class);
        request = mock(HttpServletRequest.class);
        when(request.getRemoteAddr()).thenReturn("127.0.0.1");
        when(request.getHeader("X-Forwarded-For")).thenReturn(null);
        controller = new AuthController(authDomainService, rateLimitService);
    }

    private static AuthenticatedUser demoUser() {
        return new AuthenticatedUser(1L, "demo", "我", "#D46B43", 1001L, List.of());
    }

    @Test
    @DisplayName("PKG-01 改密成功：校验旧密码 → 重哈希 → 吊销全部会话（含当前会话）")
    void changePasswordSucceedsAndRevokesAllSessions() {
        SaTokenContextMockUtil.setMockContext(() -> {
            StpUtil.login(1L);
            ApiResponse<AuthController.PasswordMessageResponse> res = controller.changePassword(
                    new AuthController.ChangePasswordRequest("stownest123", "Stownest456"));

            assertThat(res.code()).isEqualTo("OK");
            assertThat(res.data().sessionsRevoked()).isTrue();
            assertThat(res.data().message()).contains("重新登录");
            verify(authDomainService).changePassword(1L, "stownest123", "Stownest456");
            assertThat(StpUtil.isLogin()).isFalse();
        });
    }

    @Test
    @DisplayName("PKG-01 改密 401：未登录直接拒绝，不触达领域层")
    void changePasswordRequiresLogin() {
        SaTokenContextMockUtil.setMockContext(() -> {
            assertThatThrownBy(() -> controller.changePassword(
                    new AuthController.ChangePasswordRequest("stownest123", "Stownest456")))
                    .isInstanceOf(NotLoginException.class);
            verify(authDomainService, org.mockito.Mockito.never())
                    .changePassword(anyLong(), anyString(), anyString());
        });
    }

    @Test
    @DisplayName("PKG-01 改密 400：旧密码错误原样透传领域层错误码")
    void changePasswordPropagatesBadRequest() {
        SaTokenContextMockUtil.setMockContext(() -> {
            StpUtil.login(1L);
            doThrow(new BizException(ErrorCode.BAD_REQUEST, "原密码不正确"))
                    .when(authDomainService).changePassword(1L, "bad-old", "Stownest456");

            assertThatThrownBy(() -> controller.changePassword(
                    new AuthController.ChangePasswordRequest("bad-old", "Stownest456")))
                    .isInstanceOf(BizException.class)
                    .hasMessage("原密码不正确")
                    .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                            .isEqualTo(ErrorCode.BAD_REQUEST));
        });
    }

    @Test
    @DisplayName("PKG-01 改密 429：按 userId 的限流触发后抛出 RateLimitException")
    void changePasswordEnforcesPerUserRateLimit() {
        SaTokenContextMockUtil.setMockContext(() -> {
            StpUtil.login(1L);
            doThrow(new RateLimitException(ErrorCode.TOO_MANY_REQUESTS, "改密操作过于频繁，请稍后再试", 900))
                    .when(rateLimitService).checkPasswordChangeAllowed(1L);

            assertThatThrownBy(() -> controller.changePassword(
                    new AuthController.ChangePasswordRequest("stownest123", "Stownest456")))
                    .isInstanceOf(RateLimitException.class)
                    .satisfies(ex -> assertThat(((RateLimitException) ex).getRetryAfterSeconds()).isEqualTo(900));
            verify(authDomainService, org.mockito.Mockito.never())
                    .changePassword(anyLong(), anyString(), anyString());
        });
    }

    @Test
    @DisplayName("PKG-01 找回 200：存在与不存在的账号返回完全同一中性提示")
    void forgotPasswordReturnsIdenticalNeutralMessageForExistingAndUnknownAccount() {
        when(authDomainService.requestPasswordReset(anyString()))
                .thenReturn(AuthDomainService.PASSWORD_RESET_NEUTRAL_MESSAGE);
        when(authDomainService.requestPasswordReset("ghost")).thenReturn(AuthDomainService.PASSWORD_RESET_NEUTRAL_MESSAGE);

        ApiResponse<AuthController.PasswordMessageResponse> existing = controller.forgotPassword(
                new AuthController.ForgotPasswordRequest("demo"), request);
        ApiResponse<AuthController.PasswordMessageResponse> unknown = controller.forgotPassword(
                new AuthController.ForgotPasswordRequest("ghost"), request);

        assertThat(existing.data().message()).isEqualTo(unknown.data().message());
        assertThat(existing.data().message()).isEqualTo("如果账号存在，重置验证码已发送");
        assertThat(existing.data().sessionsRevoked()).isFalse();
    }

    @Test
    @DisplayName("PKG-01 找回 429：IP 与账号维度限流超限返回 429 且不发送短信")
    void forgotPasswordEnforcesRateLimit() {
        doThrow(new RateLimitException(ErrorCode.TOO_MANY_REQUESTS, "请求过于频繁，请稍后再试", 300))
                .when(rateLimitService).checkPasswordResetAllowed(eq("forgot"), any(), anyString());

        assertThatThrownBy(() -> controller.forgotPassword(
                new AuthController.ForgotPasswordRequest("demo"), request))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> assertThat(((RateLimitException) ex).getRetryAfterSeconds()).isEqualTo(300));
        verify(authDomainService, org.mockito.Mockito.never()).requestPasswordReset(anyString());
    }

    @Test
    @DisplayName("PKG-01 找回 503：短信通道未开通时明确报错，绝不返回假成功")
    void forgotPasswordSurfacesSmsChannelUnavailable() {
        when(authDomainService.requestPasswordReset("demo"))
                .thenThrow(new BizException(ErrorCode.SMS_CHANNEL_UNAVAILABLE));

        assertThatThrownBy(() -> controller.forgotPassword(
                new AuthController.ForgotPasswordRequest("demo"), request))
                .isInstanceOf(BizException.class)
                .hasMessage("短信通道未开通，请联系管理员")
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.SMS_CHANNEL_UNAVAILABLE));
    }

    @Test
    @DisplayName("PKG-01 重置成功：验证码 + 一次性令牌通过后吊销该账号全部会话")
    void resetPasswordSucceedsAndRevokesAllSessions() {
        SaTokenContextMockUtil.setMockContext(() -> {
            StpUtil.login(1L);
            when(authDomainService.resetPassword("demo", "123456", "Stownest456")).thenReturn(1L);

            ApiResponse<AuthController.PasswordMessageResponse> res = controller.resetPassword(
                    new AuthController.ResetPasswordRequest("demo", "123456", "Stownest456"), request);

            assertThat(res.code()).isEqualTo("OK");
            assertThat(res.data().sessionsRevoked()).isTrue();
            verify(rateLimitService).checkPasswordResetAllowed(eq("reset"), any(), eq("demo"));
            assertThat(StpUtil.isLogin()).isFalse();
        });
    }

    @Test
    @DisplayName("PKG-01 重置 400：已消费/无效令牌返回 400，且不泄露账号信息")
    void resetPasswordSurfacesInvalidToken() {
        when(authDomainService.resetPassword(anyString(), anyString(), anyString()))
                .thenThrow(new BizException(ErrorCode.BAD_REQUEST, "验证码无效或已过期，请重新获取"));

        assertThatThrownBy(() -> controller.resetPassword(
                new AuthController.ResetPasswordRequest("ghost", "123456", "Stownest456"), request))
                .isInstanceOf(BizException.class)
                .hasMessage("验证码无效或已过期，请重新获取");
    }

    @Test
    @DisplayName("PKG-01 重置 410：过期令牌返回 PASSWORD_RESET_TOKEN_EXPIRED")
    void resetPasswordSurfacesExpiredTokenAsGone() {
        when(authDomainService.resetPassword(anyString(), anyString(), anyString()))
                .thenThrow(new BizException(ErrorCode.PASSWORD_RESET_TOKEN_EXPIRED));

        assertThatThrownBy(() -> controller.resetPassword(
                new AuthController.ResetPasswordRequest("demo", "123456", "Stownest456"), request))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.PASSWORD_RESET_TOKEN_EXPIRED));
        assertThat(ErrorCode.PASSWORD_RESET_TOKEN_EXPIRED.httpStatus()).isEqualTo(410);
    }

    @Test
    @DisplayName("PKG-01 重置 429：重置接口同样受 IP/账号双维度限流保护")
    void resetPasswordEnforcesRateLimit() {
        doThrow(new RateLimitException(ErrorCode.TOO_MANY_REQUESTS, "请求过于频繁，请稍后再试", 120))
                .when(rateLimitService).checkPasswordResetAllowed(eq("reset"), any(), anyString());

        assertThatThrownBy(() -> controller.resetPassword(
                new AuthController.ResetPasswordRequest("demo", "123456", "Stownest456"), request))
                .isInstanceOf(RateLimitException.class);
        verify(authDomainService, org.mockito.Mockito.never())
                .resetPassword(anyString(), anyString(), anyString());
    }

    @Test
    @DisplayName("PKG-01 登录成功路径不因新增端点而变化（回归锚点）")
    void loginStillReturnsTokenAndHouseholds() {
        SaTokenContextMockUtil.setMockContext(() -> {
            when(authDomainService.authenticate("demo", "stownest123")).thenReturn(demoUser());

            ApiResponse<AuthController.AuthResponse> res = controller.login(
                    new AuthController.LoginRequest(null, "demo", "stownest123", "WEB"), request);

            assertThat(res.code()).isEqualTo("OK");
            assertThat(res.data().username()).isEqualTo("demo");
            assertThat(res.data().token()).isNotBlank();
        });
    }
}
