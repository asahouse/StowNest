package com.stownest.common.security;

/**
 * 屋企成员角色等级（支持同一账号跨多个屋企拥有不同角色）。
 */
public enum HouseholdRole {
    VIEWER(10),
    MEMBER(20),
    ADMIN(30),
    OWNER(40);

    private final int level;

    HouseholdRole(int level) {
        this.level = level;
    }

    public int level() {
        return level;
    }

    public boolean atLeast(HouseholdRole required) {
        return required != null && this.level >= required.level;
    }
}
