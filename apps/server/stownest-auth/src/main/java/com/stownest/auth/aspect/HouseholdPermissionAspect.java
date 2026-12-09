package com.stownest.auth.aspect;

import cn.dev33.satoken.stp.StpUtil;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import jakarta.servlet.http.HttpServletRequest;
import org.aspectj.lang.ProceedingJoinPoint;
import org.aspectj.lang.annotation.Around;
import org.aspectj.lang.annotation.Aspect;
import org.aspectj.lang.reflect.MethodSignature;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.util.Objects;

/**
 * 家庭级权限校验切面：Sa-Token 验证登录态，本切面验证当前 userId 在指定 householdId 中的角色。
 */
@Aspect
@Component
public class HouseholdPermissionAspect {

    public static final String HOUSEHOLD_HEADER = "X-Household-Id";

    private final HouseholdRoleCacheService roleCacheService;

    public HouseholdPermissionAspect(HouseholdRoleCacheService roleCacheService) {
        this.roleCacheService = roleCacheService;
    }

    @Around("@annotation(com.stownest.auth.annotation.RequireHouseholdRole) || @within(com.stownest.auth.annotation.RequireHouseholdRole)")
    public Object around(ProceedingJoinPoint joinPoint) throws Throwable {
        MethodSignature signature = (MethodSignature) joinPoint.getSignature();
        RequireHouseholdRole rule = AnnotatedElementUtils.findMergedAnnotation(
                signature.getMethod(), RequireHouseholdRole.class);
        if (rule == null) {
            rule = AnnotatedElementUtils.findMergedAnnotation(
                    joinPoint.getTarget().getClass(), RequireHouseholdRole.class);
        }
        if (rule == null) {
            return joinPoint.proceed();
        }

        long userId = currentUserId();
        Long householdId = resolveHouseholdId(signature, joinPoint.getArgs(), rule.householdIdParam());
        HouseholdRole actualRole = roleCacheService.resolveRole(householdId, userId)
                .orElseThrow(() -> new BizException(
                        ErrorCode.HOUSEHOLD_ACCESS_DENIED,
                        "当前账号不属于该屋企或访问权限已撤销"));

        if (!actualRole.atLeast(rule.value())) {
            throw new BizException(
                    ErrorCode.HOUSEHOLD_ACCESS_DENIED,
                    "需要屋企角色 " + rule.value() + " 及以上，当前为 " + actualRole);
        }

        HouseholdContext.set(userId, householdId, actualRole);
        try {
            return joinPoint.proceed();
        } finally {
            HouseholdContext.clear();
        }
    }

    protected long currentUserId() {
        return StpUtil.getLoginIdAsLong();
    }

    protected Long resolveHouseholdId(MethodSignature signature, Object[] args, String paramName) {
        Long pathId = null;
        String[] paramNames = signature.getParameterNames();
        if (paramNames != null) {
            for (int i = 0; i < paramNames.length; i++) {
                if (paramName.equals(paramNames[i]) && args[i] != null) {
                    pathId = parseHouseholdId(args[i]);
                    break;
                }
            }
        }

        Long headerId = readHeaderHouseholdId();
        if (pathId != null && headerId != null && !Objects.equals(pathId, headerId)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "路径 householdId 与 X-Household-Id 不一致");
        }

        Long resolved = pathId != null ? pathId : headerId;
        if (resolved == null || resolved <= 0) {
            throw new BizException(ErrorCode.BAD_REQUEST, "缺少有效的屋企标识 householdId");
        }
        return resolved;
    }

    protected Long readHeaderHouseholdId() {
        ServletRequestAttributes attrs = (ServletRequestAttributes) RequestContextHolder.getRequestAttributes();
        if (attrs == null) {
            return null;
        }
        HttpServletRequest request = attrs.getRequest();
        String raw = request.getHeader(HOUSEHOLD_HEADER);
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(raw.trim());
        } catch (NumberFormatException ex) {
            throw new BizException(ErrorCode.BAD_REQUEST, "X-Household-Id 格式非法");
        }
    }

    private Long parseHouseholdId(Object raw) {
        if (raw instanceof Number n) {
            return n.longValue();
        }
        try {
            return Long.parseLong(raw.toString().trim());
        } catch (NumberFormatException ex) {
            throw new BizException(ErrorCode.BAD_REQUEST, "householdId 格式非法");
        }
    }
}
