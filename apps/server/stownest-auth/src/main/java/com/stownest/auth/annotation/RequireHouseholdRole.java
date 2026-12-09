package com.stownest.auth.annotation;

import com.stownest.common.security.HouseholdRole;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 声明接口或方法需要的最低屋企成员角色等级。
 * 通过路径参数或 X-Household-Id Header 解析目标 householdId，与 Sa-Token 登录态解耦。
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface RequireHouseholdRole {

    HouseholdRole value() default HouseholdRole.VIEWER;

    String householdIdParam() default "householdId";
}
