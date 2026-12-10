package com.stownest.auth.config;

import cn.dev33.satoken.interceptor.SaInterceptor;
import cn.dev33.satoken.router.SaHttpMethod;
import cn.dev33.satoken.router.SaRouter;
import cn.dev33.satoken.stp.StpUtil;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.util.Arrays;

/**
 * Sa-Token 登录认证与 CORS 跨域拦截配置。
 */
@Configuration
public class SaTokenWebConfig implements WebMvcConfigurer {

    @Value("${stownest.cors.allowed-origin-patterns:http://localhost:*,http://127.0.0.1:*,capacitor://localhost,https://localhost}")
    private String allowedOriginPatternsRaw;

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        String[] patterns = Arrays.stream((allowedOriginPatternsRaw == null ? "" : allowedOriginPatternsRaw).split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toArray(String[]::new);
        if (patterns.length == 0) {
            patterns = new String[]{"capacitor://localhost", "https://localhost"};
        }
        registry.addMapping("/api/**")
                .allowedOriginPatterns(patterns)
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                .exposedHeaders("sw8", "Retry-After", "X-RateLimit-Remaining", "X-RateLimit-Daily-Remaining")
                .allowCredentials(true)
                .maxAge(3600);
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new SaInterceptor(handle -> {
                    SaRouter.match(SaHttpMethod.OPTIONS).stop();
                    StpUtil.checkLogin();
                }))
                .addPathPatterns("/api/v1/**")
                .excludePathPatterns(
                        "/api/v1/health",
                        "/api/v1/auth/login",
                        "/api/v1/auth/register",
                        // 找回/重置密码为未登录场景（凭手机号验证码 + 一次性令牌），必须免登录；
                        // 改密 /password/change 仍需登录，不在此白名单内。
                        "/api/v1/auth/password/forgot",
                        "/api/v1/auth/password/reset",
                        "/api/v1/telemetry/frontend",
                        "/swagger-ui/**",
                        "/swagger-ui.html",
                        "/v3/api-docs/**"
                );
    }
}
