package com.stownest.api;

import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.aspect.HouseholdPermissionAspect;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.auth.spi.HouseholdMemberRoleLoader;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class HouseholdPermissionAspectTest {

    @AfterEach
    void cleanup() {
        HouseholdContext.clear();
    }

    static class DemoHouseholdService {
        @RequireHouseholdRole(HouseholdRole.VIEWER)
        public HouseholdContext.Snapshot readSpace(Long householdId) {
            return HouseholdContext.current().orElseThrow();
        }

        @RequireHouseholdRole(HouseholdRole.ADMIN)
        public HouseholdContext.Snapshot editLayout(Long householdId) {
            return HouseholdContext.current().orElseThrow();
        }
    }

    @Test
    void sameAccountHasIndependentRolesAcrossHouseholdsAndContextCleansUp() {
        Map<String, String> fakeRedis = new ConcurrentHashMap<>();
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenAnswer(inv -> fakeRedis.get(inv.<String>getArgument(0)));
        doAnswer(inv -> {
            fakeRedis.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(redisTemplate.delete(anyString())).thenAnswer(inv -> fakeRedis.remove(inv.<String>getArgument(0)) != null);

        // userId=10: 在屋企 1001 为 OWNER，在父母屋企 1002 为 MEMBER，不属于 1003
        HouseholdMemberRoleLoader loader = (householdId, userId) -> {
            if (userId != 10L) return Optional.empty();
            if (householdId == 1001L) return Optional.of(HouseholdRole.OWNER);
            if (householdId == 1002L) return Optional.of(HouseholdRole.MEMBER);
            return Optional.empty();
        };

        HouseholdRoleCacheService cacheService = new HouseholdRoleCacheService(redisTemplate, loader);
        HouseholdPermissionAspect aspect = new HouseholdPermissionAspect(cacheService) {
            @Override
            protected long currentUserId() {
                return 10L;
            }
        };

        AspectJProxyFactory factory = new AspectJProxyFactory(new DemoHouseholdService());
        factory.addAspect(aspect);
        DemoHouseholdService proxy = factory.getProxy();

        // 1. 自己屋企 1001 可以编辑布局 (OWNER >= ADMIN)
        HouseholdContext.Snapshot ownSnap = proxy.editLayout(1001L);
        assertThat(ownSnap.householdId()).isEqualTo(1001L);
        assertThat(ownSnap.role()).isEqualTo(HouseholdRole.OWNER);
        assertThat(HouseholdContext.current()).isEmpty();

        // 2. 父母屋企 1002 可以查看 (MEMBER >= VIEWER)，但禁止编辑布局 (MEMBER < ADMIN)
        HouseholdContext.Snapshot parentSnap = proxy.readSpace(1002L);
        assertThat(parentSnap.householdId()).isEqualTo(1002L);
        assertThat(parentSnap.role()).isEqualTo(HouseholdRole.MEMBER);

        assertThatThrownBy(() -> proxy.editLayout(1002L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        assertThat(HouseholdContext.current()).isEmpty();

        // 3. 陌生屋企 1003 拦截防 IDOR 越权
        assertThatThrownBy(() -> proxy.readSpace(1003L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        // 4. 校验 Redis 缓存写入与失效逻辑
        assertThat(fakeRedis).containsKey(HouseholdRoleCacheService.buildKey(1001L, 10L));
        cacheService.evict(1001L, 10L);
        assertThat(fakeRedis).doesNotContainKey(HouseholdRoleCacheService.buildKey(1001L, 10L));
    }
}
