package com.stownest.api.controller;

import cn.dev33.satoken.stp.StpUtil;
import com.stownest.common.api.ApiResponse;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.service.AuthDomainService;
import com.stownest.domain.service.AuthDomainService.AuthenticatedUser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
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

    public AuthController(AuthDomainService authDomainService) {
        this.authDomainService = authDomainService;
    }

    public record LoginRequest(
            @NotBlank String username,
            @NotBlank String password,
            String deviceType
    ) {
    }

    public record RegisterRequest(
            @NotBlank String username,
            @NotBlank String password,
            String nickname,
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

    @Operation(summary = "跨端账号登录（校验 PostgreSQL users 表并签发 Sa-Token 设备会话）")
    @PostMapping("/login")
    public ApiResponse<AuthResponse> login(@Valid @RequestBody LoginRequest req) {
        AuthenticatedUser user = authDomainService.authenticate(req.username(), req.password());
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

    @Operation(summary = "注册新账号（自动创建默认屋企与单柜起步模板）")
    @PostMapping("/register")
    public ApiResponse<AuthResponse> register(@Valid @RequestBody RegisterRequest req) {
        AuthenticatedUser user = authDomainService.register(req.username(), req.password(), req.nickname());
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

    @Operation(summary = "获取当前账号信息及所属屋企摘要")
    @GetMapping("/me")
    public ApiResponse<AuthResponse> me() {
        long userId = StpUtil.getLoginIdAsLong();
        AuthenticatedUser user = authDomainService.loadUserSummary(userId);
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
}
