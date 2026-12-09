package com.stownest.auth.spi;

import com.stownest.common.security.HouseholdRole;

import java.util.Optional;

/**
 * 由 domain 层实现的成员角色查询端口，避免 auth 模块反向依赖持久层。
 */
public interface HouseholdMemberRoleLoader {

    Optional<HouseholdRole> loadRole(Long householdId, Long userId);
}
