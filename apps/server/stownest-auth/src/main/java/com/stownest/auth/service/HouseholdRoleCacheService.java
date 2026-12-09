package com.stownest.auth.service;

import com.stownest.auth.spi.HouseholdMemberRoleLoader;
import com.stownest.common.security.HouseholdRole;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.util.Optional;

/**
 * 屋企成员角色 Redis 缓存服务：
 * - 缓存键按 (householdId, userId) 精确隔离，避免与 Sa-Token 全局会话混淆；
 * - 成员降权、踢出或退出时立即失效缓存。
 */
@Service
public class HouseholdRoleCacheService {

    private static final String KEY_PREFIX = "stownest:hm:role:";
    private static final String NONE_MARKER = "__NONE__";
    private static final Duration CACHE_TTL = Duration.ofMinutes(10);

    private final StringRedisTemplate redisTemplate;
    private final HouseholdMemberRoleLoader roleLoader;

    public HouseholdRoleCacheService(StringRedisTemplate redisTemplate,
                                     HouseholdMemberRoleLoader roleLoader) {
        this.redisTemplate = redisTemplate;
        this.roleLoader = roleLoader;
    }

    public Optional<HouseholdRole> resolveRole(Long householdId, Long userId) {
        String key = buildKey(householdId, userId);
        String cached = redisTemplate.opsForValue().get(key);
        if (NONE_MARKER.equals(cached)) {
            return Optional.empty();
        }
        if (cached != null) {
            try {
                return Optional.of(HouseholdRole.valueOf(cached));
            } catch (IllegalArgumentException ignored) {
                redisTemplate.delete(key);
            }
        }

        Optional<HouseholdRole> loaded = roleLoader.loadRole(householdId, userId);
        if (loaded.isPresent()) {
            redisTemplate.opsForValue().set(key, loaded.get().name(), CACHE_TTL);
        } else {
            redisTemplate.opsForValue().set(key, NONE_MARKER, Duration.ofMinutes(1));
        }
        return loaded;
    }

    public void evict(Long householdId, Long userId) {
        redisTemplate.delete(buildKey(householdId, userId));
    }

    public static String buildKey(Long householdId, Long userId) {
        return KEY_PREFIX + householdId + ":" + userId;
    }
}
