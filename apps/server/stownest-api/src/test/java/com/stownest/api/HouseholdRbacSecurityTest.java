package com.stownest.api;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.aspect.HouseholdPermissionAspect;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.auth.spi.HouseholdMemberRoleLoader;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.service.HouseholdDomainService;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.SpaceDomainService;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.aop.aspectj.annotation.AspectJProxyFactory;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class HouseholdRbacSecurityTest {

    @BeforeAll
    static void initMybatisTableInfo() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, UserEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdInviteEntity.class);
        TableInfoHelper.initTableInfo(assistant, RoomEntity.class);
        TableInfoHelper.initTableInfo(assistant, FurnitureEntity.class);
        TableInfoHelper.initTableInfo(assistant, CompartmentEntity.class);
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, ActivityLogEntity.class);
    }

    @AfterEach
    void cleanup() {
        HouseholdContext.clear();
        RequestContextHolder.resetRequestAttributes();
    }

    static class TestScopedEndpoint {
        @RequireHouseholdRole(HouseholdRole.VIEWER)
        public HouseholdContext.Snapshot view(Long householdId) {
            return HouseholdContext.current().orElseThrow();
        }

        @RequireHouseholdRole(HouseholdRole.MEMBER)
        public void failWithRuntime(Long householdId) {
            throw new IllegalStateException("boom inside endpoint");
        }
    }

    @Test
    void householdRoleHierarchyCoversAllCombinations() {
        HouseholdRole[] roles = HouseholdRole.values();
        for (HouseholdRole actual : roles) {
            assertThat(actual.atLeast(null)).isFalse();
            for (HouseholdRole required : roles) {
                assertThat(actual.atLeast(required)).isEqualTo(actual.level() >= required.level());
            }
        }
    }

    @Test
    void permissionAspectValidatesHeaderConsistencyMalformedInputAndCleansContextOnException() {
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenReturn(HouseholdRole.OWNER.name());

        HouseholdRoleCacheService cacheService = new HouseholdRoleCacheService(redisTemplate, (h, u) -> Optional.empty());
        HouseholdPermissionAspect aspect = new HouseholdPermissionAspect(cacheService) {
            @Override
            protected long currentUserId() {
                return 1L;
            }
        };

        AspectJProxyFactory factory = new AspectJProxyFactory(new TestScopedEndpoint());
        factory.addAspect(aspect);
        TestScopedEndpoint proxy = factory.getProxy();

        // Matching path and X-Household-Id header passes
        bindHeader("1001");
        HouseholdContext.Snapshot ok = proxy.view(1001L);
        assertThat(ok.householdId()).isEqualTo(1001L);
        assertThat(ok.role()).isEqualTo(HouseholdRole.OWNER);
        assertThat(HouseholdContext.current()).isEmpty();

        // Path and header mismatch -> 400 BAD_REQUEST
        bindHeader("1002");
        assertThatThrownBy(() -> proxy.view(1001L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        // Non-numeric header -> 400 BAD_REQUEST
        bindHeader("abc");
        assertThatThrownBy(() -> proxy.view(1001L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        // Missing or <= 0 householdId -> 400 BAD_REQUEST
        RequestContextHolder.resetRequestAttributes();
        assertThatThrownBy(() -> proxy.view(null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> proxy.view(0L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> proxy.view(-5L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        // Header-only resolution when path param is null
        bindHeader("1001");
        assertThat(proxy.view(null).householdId()).isEqualTo(1001L);

        // Exception inside advised method still clears ThreadLocal HouseholdContext
        assertThatThrownBy(() -> proxy.failWithRuntime(1001L))
                .isInstanceOf(IllegalStateException.class);
        assertThat(HouseholdContext.current()).isEmpty();
    }

    @Test
    void roleCacheServiceHandlesPositiveNegativeCorruptedValuesAndImmediateEviction() {
        Map<String, String> store = new ConcurrentHashMap<>();
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        when(valueOps.get(anyString())).thenAnswer(inv -> store.get(inv.<String>getArgument(0)));
        doAnswer(inv -> {
            store.put(inv.getArgument(0), inv.getArgument(1));
            return null;
        }).when(valueOps).set(anyString(), anyString(), any(Duration.class));
        when(redisTemplate.delete(anyString())).thenAnswer(inv -> store.remove(inv.<String>getArgument(0)) != null);

        AtomicInteger dbLoads = new AtomicInteger();
        HouseholdMemberRoleLoader loader = (householdId, userId) -> {
            dbLoads.incrementAndGet();
            if (householdId == 1001L && userId == 3L) return Optional.of(HouseholdRole.MEMBER);
            return Optional.empty();
        };

        HouseholdRoleCacheService cacheService = new HouseholdRoleCacheService(redisTemplate, loader);

        // Negative marker __NONE__ cached for 1 minute
        assertThat(cacheService.resolveRole(1001L, 99L)).isEmpty();
        verify(valueOps).set(eq("stownest:hm:role:1001:99"), eq("__NONE__"), eq(Duration.ofMinutes(1)));
        assertThat(cacheService.resolveRole(1001L, 99L)).isEmpty();
        assertThat(dbLoads.get()).isEqualTo(1);

        // Corrupted Redis entry triggers delete + DB reload + 10m positive cache repair
        String dadKey = HouseholdRoleCacheService.buildKey(1001L, 3L);
        store.put(dadKey, "INVALID_ROLE_VALUE");
        Optional<HouseholdRole> healed = cacheService.resolveRole(1001L, 3L);
        assertThat(healed).contains(HouseholdRole.MEMBER);
        verify(redisTemplate).delete(dadKey);
        verify(valueOps).set(eq(dadKey), eq("MEMBER"), eq(Duration.ofMinutes(10)));

        // Eviction clears key immediately
        cacheService.evict(1001L, 3L);
        assertThat(store).doesNotContainKey(dadKey);
    }

    @Test
    void domainServicesEnforceCrossHouseholdIsolationOptimisticLock409AndSoleOwnerGuard() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        FurnitureMapper furnitureMapper = mock(FurnitureMapper.class);
        RoomMapper roomMapper = mock(RoomMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        ActivityLogMapper activityLogMapper = mock(ActivityLogMapper.class);
        HouseholdMapper householdMapper = mock(HouseholdMapper.class);
        UserMapper userMapper = mock(UserMapper.class);
        HouseholdInviteMapper householdInviteMapper = mock(HouseholdInviteMapper.class);
        HouseholdRoleCacheService roleCacheService = mock(HouseholdRoleCacheService.class);

        SpaceDomainService spaceService = new SpaceDomainService(
                householdMapper, householdMemberMapper, userMapper,
                roomMapper, furnitureMapper, compartmentMapper,
                itemMapper, activityLogMapper
        );
        EmbeddingPort embeddingPort = (hhId, text) -> new EmbeddingResult("mock", 1024, new float[1024]);
        ItemDomainService itemService = new ItemDomainService(
                itemMapper, compartmentMapper, furnitureMapper, roomMapper,
                householdMemberMapper, activityLogMapper, spaceService, embeddingPort
        );
        HouseholdDomainService householdService = new HouseholdDomainService(
                householdMapper, householdMemberMapper, householdInviteMapper, userMapper,
                activityLogMapper, roleCacheService, spaceService
        );

        // Cross-household roomId on createFurniture -> 404
        RoomEntity foreignRoom = new RoomEntity();
        foreignRoom.setId(201L);
        foreignRoom.setHouseholdId(1002L);
        when(roomMapper.selectById(201L)).thenReturn(foreignRoom);
        assertThatThrownBy(() -> spaceService.createFurniture(1001L, 201L, "柜子", null, null, null, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));

        // Cross-household compartmentId on createItem -> 403 HOUSEHOLD_ACCESS_DENIED
        CompartmentEntity foreignComp = new CompartmentEntity();
        foreignComp.setId(20001L);
        foreignComp.setHouseholdId(1002L);
        when(compartmentMapper.selectById(20001L)).thenReturn(foreignComp);
        assertThatThrownBy(() -> itemService.createItem(1001L, 1L, 20001L, "创可贴", "日用", null, null, false))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        // Cross-household itemId on takeItem -> 404
        ItemEntity foreignItem = new ItemEntity();
        foreignItem.setId(21L);
        foreignItem.setHouseholdId(1002L);
        when(itemMapper.selectById(21L)).thenReturn(foreignItem);
        assertThatThrownBy(() -> itemService.takeItem(1001L, 21L, 1L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));

        // Optimistic lock conflict on takeItem -> 409 CONFLICT
        ItemEntity validItem = new ItemEntity();
        validItem.setId(1L);
        validItem.setHouseholdId(1001L);
        validItem.setCompartmentId(10003L);
        validItem.setName("布洛芬缓释胶囊");
        validItem.setVersion(1);
        when(itemMapper.selectById(1L)).thenReturn(validItem);
        when(itemMapper.updateById(any(ItemEntity.class))).thenReturn(0);
        assertThatThrownBy(() -> itemService.takeItem(1001L, 1L, 1L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        // Sole OWNER demotion guard -> 400 BAD_REQUEST; multi-owner demotion -> succeeds and evicts cache
        HouseholdMemberEntity ownerMember = new HouseholdMemberEntity();
        ownerMember.setId(1L);
        ownerMember.setHouseholdId(1001L);
        ownerMember.setUserId(1L);
        ownerMember.setRole(HouseholdRole.OWNER.name());
        when(householdMemberMapper.selectOne(any())).thenReturn(ownerMember);
        when(householdMemberMapper.selectCount(any())).thenReturn(1L);

        assertThatThrownBy(() -> householdService.updateMemberRole(1001L, 1L, HouseholdRole.ADMIN))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        when(householdMemberMapper.selectCount(any())).thenReturn(2L);
        HouseholdRole nextRole = householdService.updateMemberRole(1001L, 1L, HouseholdRole.ADMIN);
        assertThat(nextRole).isEqualTo(HouseholdRole.ADMIN);
        verify(roleCacheService).evict(1001L, 1L);
    }

    private static void bindHeader(String headerVal) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.addHeader(HouseholdPermissionAspect.HOUSEHOLD_HEADER, headerVal);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
    }
}
