package com.stownest.api.controller;

import cn.dev33.satoken.stp.StpUtil;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.service.AuthDomainService;
import com.stownest.domain.service.AuthDomainService.AuthenticatedUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@Tag(name = "Auth", description = "跨端账号登录与设备会话管理")
@RestController
@RequestMapping("/api/v1/auth")
public class AuthController {

    private final AuthDomainService authDomainService;
    private final RedisRateLimitService rateLimitService;

    public AuthController(AuthDomainService authDomainService, RedisRateLimitService rateLimitService) {
        this.authDomainService = authDomainService;
        this.rateLimitService = rateLimitService;
    }

    public record LoginRequest(
            String username,
            String account,
            @NotBlank String password,
            String deviceType
    ) {
        public String resolvedAccount() {
            if (account != null && !account.isBlank()) {
                return account.trim();
            }
            return username != null ? username.trim() : null;
        }
    }

    public record RegisterRequest(
            @NotBlank String username,
            @NotBlank String password,
            String nickname,
            String phone,
            String deviceType
    ) {
    }

    public record AuthResponse(
            String token,
            long userId,
            String username,
            String nickname,
            String avatarBg,
            String deviceType,
            Long defaultHouseholdId,
            List<HouseholdSummary> households
    ) {
    }

    public record ChangePasswordRequest(@NotBlank String oldPassword, @NotBlank String newPassword) {
    }

    public record ForgotPasswordRequest(@NotBlank String account) {
    }

    public record ResetPasswordRequest(
            @NotBlank String account,
            @NotBlank String code,
            @NotBlank String newPassword
    ) {
    }

    public record PasswordMessageResponse(String message, boolean sessionsRevoked) {
    }

    @Operation(summary = "跨端账号登录（支持用户名或手机号，带防爆破限流与 Argon2id 惰性升级）")
    @PostMapping("/login")
    public ApiResponse<AuthResponse> login(
            @Valid @RequestBody LoginRequest req,
            HttpServletRequest request) {
        String accountKey = req.resolvedAccount();
        if (accountKey == null || accountKey.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请输入用户名或手机号");
        }
        String clientIp = resolveClientIp(request);
        rateLimitService.checkLoginAllowed(clientIp, accountKey);

        AuthenticatedUser user;
        try {
            user = authDomainService.authenticate(accountKey, req.password());
        } catch (BizException ex) {
            if (ex.getErrorCode() == ErrorCode.UNAUTHORIZED) {
                rateLimitService.recordLoginFailure(accountKey);
            }
            throw ex;
        }
        rateLimitService.clearLoginFailure(accountKey);

        String device = (req.deviceType() == null || req.deviceType().isBlank()) ? "ANDROID" : req.deviceType();
        StpUtil.login(user.userId(), device);
        return ApiResponse.ok(new AuthResponse(
                StpUtil.getTokenValue(),
                user.userId(),
                user.username(),
                user.nickname(),
                user.avatarBg(),
                device,
                user.defaultHouseholdId(),
                user.households()
        ));
    }

    @Operation(summary = "注册新账号（仅创建空白屋企 + OWNER 成员关系；不预置房间/家具）")
    @PostMapping("/register")
    public ApiResponse<AuthResponse> register(@Valid @RequestBody RegisterRequest req) {
        AuthenticatedUser user = authDomainService.register(
                req.username(), req.password(), req.nickname(), req.phone()
        );
        String device = (req.deviceType() == null || req.deviceType().isBlank()) ? "ANDROID" : req.deviceType();
        StpUtil.login(user.userId(), device);
        return ApiResponse.ok(new AuthResponse(
                StpUtil.getTokenValue(),
                user.userId(),
                user.username(),
                user.nickname(),
                user.avatarBg(),
                device,
                user.defaultHouseholdId(),
                user.households()
        ));
    }

    @Operation(summary = "退出当前设备登录")
    @PostMapping("/logout")
    public ApiResponse<Void> logout() {
        StpUtil.logout();
        return ApiResponse.ok();
    }

    @Operation(summary = "登录态改密（校验旧密码 + Argon2id 重哈希 + 吊销全部会话，需用新密码重新登录）")
    @PostMapping("/password/change")
    public ApiResponse<PasswordMessageResponse> changePassword(
            @Valid @RequestBody ChangePasswordRequest req) {
        long userId = StpUtil.getLoginIdAsLong();
        rateLimitService.checkPasswordChangeAllowed(userId);

        authDomainService.changePassword(userId, req.oldPassword(), req.newPassword());
        // 取舍：改密后吊销该账号全部会话（含当前会话），前端回到登录页强制用新密码重登，
        // 避免旧设备上已泄露的 Token 继续有效。
        StpUtil.logout(userId);
        return ApiResponse.ok(new PasswordMessageResponse("密码已更新，请使用新密码重新登录", true));
    }

    @Operation(summary = "找回密码（发码；账号存在与否返回同一中性提示，短信通道未开通时返回 503）")
    @PostMapping("/password/forgot")
    public ApiResponse<PasswordMessageResponse> forgotPassword(
            @Valid @RequestBody ForgotPasswordRequest req,
            HttpServletRequest request) {
        rateLimitService.checkPasswordResetAllowed("forgot", resolveClientIp(request), req.account());
        String message = authDomainService.requestPasswordReset(req.account());
        return ApiResponse.ok(new PasswordMessageResponse(message, false));
    }

    @Operation(summary = "重置密码（短信验证码 + 一次性令牌双校验，成功后吊销全部会话）")
    @PostMapping("/password/reset")
    public ApiResponse<PasswordMessageResponse> resetPassword(
            @Valid @RequestBody ResetPasswordRequest req,
            HttpServletRequest request) {
        rateLimitService.checkPasswordResetAllowed("reset", resolveClientIp(request), req.account());
        Long userId = authDomainService.resetPassword(req.account(), req.code(), req.newPassword());
        StpUtil.logout(userId);
        return ApiResponse.ok(new PasswordMessageResponse("密码已重置，请使用新密码登录", true));
    }

    @Operation(summary = "获取当前账号信息及所属屋企摘要")
    @GetMapping("/me")
    public ApiResponse<AuthResponse> me() {
        long userId = StpUtil.getLoginIdAsLong();
        AuthenticatedUser user;
        try {
            user = authDomainService.loadUserSummary(userId);
        } catch (BizException ex) {
            if (ex.getErrorCode() == ErrorCode.FORBIDDEN) {
                StpUtil.logout();
            }
            throw ex;
        }
        return ApiResponse.ok(new AuthResponse(
                StpUtil.getTokenValue(),
                user.userId(),
                user.username(),
                user.nickname(),
                user.avatarBg(),
                StpUtil.getLoginDeviceType(),
                user.defaultHouseholdId(),
                user.households()
        ));
    }

    private static String resolveClientIp(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        String xff = request.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            int comma = xff.indexOf(',');
            return (comma > 0 ? xff.substring(0, comma) : xff).trim();
        }
        return request.getRemoteAddr();
    }
}
