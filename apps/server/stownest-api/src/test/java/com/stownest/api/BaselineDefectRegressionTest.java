package com.stownest.api;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.controller.AiScanController;
import com.stownest.api.controller.ItemController;
import com.stownest.api.controller.TelemetryController;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.auth.service.RedisRateLimitService;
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
import com.stownest.domain.service.AuthDomainService;
import com.stownest.domain.service.HouseholdDomainService;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.SpaceDomainService;
import com.stownest.domain.util.PasswordHashUtil;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Method;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 基线缺陷预期红灯回归套件（QA-BUG-001 ~ QA-BUG-008）：
 * - 在 da2b380 基线上全部精准红灯失败（断言失败，零运行错误）；
 * - 待架构师 Lane A 修复合入后执行 -Dgroups=expected-red-baseline 验收转绿。
 */
@Tag("expected-red-baseline")
class BaselineDefectRegressionTest {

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
    }

    @Test
    void qaBug001_aiPhotoScanMustRejectForeignCompartmentId() {
        VisionScanPort visionScanPort = mock(VisionScanPort.class);
        when(visionScanPort.scanCompartmentPhoto(any()))
                .thenReturn(new PhotoScanResult("mock-agentscope", List.of()));
        StowNestMetrics metrics = mock(StowNestMetrics.class);
        SpaceDomainService spaceDomainService = mock(SpaceDomainService.class);
        RedisRateLimitService rateLimitService = mock(RedisRateLimitService.class);
        // PR-A1 签名：AiScanController(VisionScanPort, StowNestMetrics, SpaceDomainService, RedisRateLimitService)
        AiScanController controller = new AiScanController(
                visionScanPort, metrics, spaceDomainService, rateLimitService
        );

        // PR-A1：归属校验已前移至控制器（spaceDomainService.requireHouseholdCompartment）
        when(spaceDomainService.requireHouseholdCompartment(1001L, 20001L))
                .thenThrow(new BizException(
                        ErrorCode.HOUSEHOLD_ACCESS_DENIED,
                        "目标储物格不存在或不属于当前屋企"
                ));

        HouseholdContext.set(1L, 1001L, HouseholdRole.OWNER);
        AiScanController.ScanBody foreignCompartmentReq =
                new AiScanController.ScanBody(20001L, null, "父母家药箱");

        assertThatThrownBy(() -> controller.photoScan(1001L, foreignCompartmentReq))
                .as("QA-BUG-001: photoScan must reject compartmentId belonging to another household")
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        verify(visionScanPort, never()).scanCompartmentPhoto(any());
    }

    @Test
    void qaBug002_adminInviteMustNotGrantAdminRole() {
        HouseholdDomainService service = new HouseholdDomainService(
                mock(HouseholdMapper.class),
                mock(HouseholdMemberMapper.class),
                mock(HouseholdInviteMapper.class),
                mock(UserMapper.class),
                mock(ActivityLogMapper.class),
                mock(HouseholdRoleCacheService.class),
                mock(SpaceDomainService.class)
        );

        HouseholdContext.set(2L, 1001L, HouseholdRole.ADMIN);

        // PR-A1：ADMIN 不得签发 ADMIN / OWNER 邀请码，直接拒绝（比静默降级更强的拦截）
        assertThatThrownBy(() -> service.createInvite(1001L, 2L, HouseholdRole.ADMIN))
                .as("QA-BUG-002: ADMIN must not be allowed to issue ADMIN invite codes")
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        assertThatThrownBy(() -> service.createInvite(1001L, 2L, HouseholdRole.OWNER))
                .as("QA-BUG-002: ADMIN must not be allowed to issue OWNER invite codes")
                .isInstanceOf(BizException.class);

        // 正向对照：ADMIN 仍可正常签发 MEMBER / VIEWER 邀请码
        HouseholdInviteEntity memberInvite = service.createInvite(1001L, 2L, HouseholdRole.MEMBER);
        assertThat(memberInvite.getDefaultRole()).isEqualTo(HouseholdRole.MEMBER.name());
        HouseholdInviteEntity viewerInvite = service.createInvite(1001L, 2L, HouseholdRole.VIEWER);
        assertThat(viewerInvite.getDefaultRole()).isEqualTo(HouseholdRole.VIEWER.name());
    }

    @Test
    void qaBug003_joinByInviteCodeMustEnforceAtomicMaxUses() {
        HouseholdMapper householdMapper = mock(HouseholdMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        HouseholdInviteMapper householdInviteMapper = mock(HouseholdInviteMapper.class);
        UserMapper userMapper = mock(UserMapper.class);
        HouseholdRoleCacheService roleCacheService = mock(HouseholdRoleCacheService.class);

        HouseholdDomainService service = new HouseholdDomainService(
                householdMapper, householdMemberMapper, householdInviteMapper, userMapper,
                mock(ActivityLogMapper.class), roleCacheService, mock(SpaceDomainService.class)
        );

        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(1001L);
        hh.setName("我的屋企");
        hh.setSnapshotVersion(12);
        when(householdMapper.selectById(1001L)).thenReturn(hh);

        when(householdInviteMapper.selectByCodeForUpdate(any())).thenAnswer(inv -> {
            HouseholdInviteEntity snapshot = new HouseholdInviteEntity();
            snapshot.setId(501L);
            snapshot.setHouseholdId(1001L);
            snapshot.setInviteCode("ONEUSE");
            snapshot.setDefaultRole(HouseholdRole.MEMBER.name());
            snapshot.setExpiresAt(Instant.now().plusSeconds(3600));
            snapshot.setMaxUses(1);
            snapshot.setUsedCount(0);
            return snapshot;
        });

        AtomicInteger atomicSlot = new AtomicInteger(1);
        // PR-A1：原子条件自增 incrementUsedCountIfAvailable（WHERE used_count < max_uses）
        when(householdInviteMapper.incrementUsedCountIfAvailable(501L))
                .thenAnswer(inv -> atomicSlot.getAndDecrement() > 0 ? 1 : 0);
        when(householdInviteMapper.updateById(any(HouseholdInviteEntity.class))).thenReturn(1);
        when(householdMemberMapper.selectOne(any())).thenReturn(null);

        UserEntity u4 = new UserEntity();
        u4.setId(4L);
        u4.setNickname("访客4");
        UserEntity u5 = new UserEntity();
        u5.setId(5L);
        u5.setNickname("访客5");
        when(userMapper.selectById(4L)).thenReturn(u4);
        when(userMapper.selectById(5L)).thenReturn(u5);

        int succeeded = 0;
        for (long uid : new long[]{4L, 5L}) {
            try {
                service.joinByInviteCode(uid, "ONEUSE");
                succeeded++;
            } catch (BizException ignored) {
                // Expected once atomic conditional increment is implemented
            }
        }

        assertThat(succeeded)
                .as("QA-BUG-003: concurrent joins on max_uses=1 invite must allow at most 1 user")
                .isEqualTo(1);
    }

    @Test
    void qaBug004_disabledUserMustBeRejectedAndPasswordShouldNotUseFixedSha256Salt() {
        UserMapper userMapper = mock(UserMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        HouseholdMapper householdMapper = mock(HouseholdMapper.class);
        RoomMapper roomMapper = mock(RoomMapper.class);
        FurnitureMapper furnitureMapper = mock(FurnitureMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        HouseholdDomainService householdDomainService = mock(HouseholdDomainService.class);

        AuthDomainService authService = new AuthDomainService(
                userMapper, householdMapper, householdMemberMapper,
                roomMapper, furnitureMapper, compartmentMapper, householdDomainService,
                mock(com.stownest.domain.mapper.PasswordResetTokenMapper.class),
                mock(com.stownest.auth.spi.SmsCodePort.class)
        );

        UserEntity disabledUser = new UserEntity();
        disabledUser.setId(1L);
        disabledUser.setUsername("demo");
        disabledUser.setNickname("我");
        disabledUser.setAvatarBg("#D46B43");
        disabledUser.setPasswordHash(PasswordHashUtil.hash("stownest123"));
        disabledUser.setStatus((short) 0);

        when(userMapper.selectOne(any())).thenReturn(disabledUser);
        when(userMapper.selectById(1L)).thenReturn(disabledUser);
        when(householdDomainService.listUserHouseholds(1L)).thenReturn(List.of());

        assertThatThrownBy(() -> authService.authenticate("demo", "stownest123"))
                .as("QA-BUG-004: disabled user (status=0) must be rejected at login")
                .isInstanceOf(BizException.class);

        assertThat(PasswordHashUtil.hash("stownest123"))
                .as("QA-BUG-004 / DEC-03: password hash must upgrade from fixed-salt SHA-256 to Argon2id")
                .startsWith("$argon2id$");
    }

    @Test
    void qaBug005_telemetryErrorKindMustBeBoundedAgainstCardinalityExplosion() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        HouseholdEventBroker eventBroker = new HouseholdEventBroker();
        StowNestMetrics metrics = new StowNestMetrics(registry, eventBroker, "http://127.0.0.1:1");
        RedisRateLimitService rateLimitService = mock(RedisRateLimitService.class);
        // PR-A1 签名：TelemetryController(StowNestMetrics, RedisRateLimitService)
        TelemetryController controller = new TelemetryController(metrics, rateLimitService);
        HttpServletRequest request = mock(HttpServletRequest.class);
        when(request.getRemoteAddr()).thenReturn("127.0.0.1");

        for (int i = 0; i < 100; i++) {
            // PR-A1 签名：ingestFrontend(FrontendTelemetryPayload, HttpServletRequest)
            controller.ingestFrontend(new TelemetryController.FrontendTelemetryPayload(
                    null, null, null, null, "rand_attack_" + i, "simulated cardinality attack"
            ), request);
        }

        int seriesCount = registry.find("stownest_frontend_errors_total").counters().size();
        assertThat(seriesCount)
                .as("QA-BUG-005: errorKind metric tag must normalize to a fixed enum allowlist")
                .isLessThanOrEqualTo(6);
    }

    @Test
    void qaBug006_takeItemShouldAcceptAndValidateExpectedVersion() throws NoSuchMethodException {
        Method takeEndpoint = null;
        for (Method m : ItemController.class.getDeclaredMethods()) {
            if ("take".equals(m.getName())) {
                takeEndpoint = m;
                break;
            }
        }
        assertThat(takeEndpoint).isNotNull();
        assertThat(takeEndpoint.getParameterCount())
                .as("QA-BUG-006: ItemController.take must accept expectedVersion payload/parameter")
                .isGreaterThanOrEqualTo(3);
    }

    @Test
    void qaBug007_returnItemMustEnforceOptimisticLockInsteadOfBypassingVersionCheck() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        ActivityLogMapper activityLogMapper = mock(ActivityLogMapper.class);
        HouseholdMapper householdMapper = mock(HouseholdMapper.class);
        SpaceDomainService spaceService = new SpaceDomainService(
                householdMapper, householdMemberMapper, mock(UserMapper.class),
                mock(RoomMapper.class), mock(FurnitureMapper.class),
                compartmentMapper, itemMapper, activityLogMapper
        );
        EmbeddingPort embeddingPort = (hhId, text) -> new EmbeddingResult("mock", 1024, new float[1024]);
        ItemDomainService itemService = new ItemDomainService(
                itemMapper, compartmentMapper, mock(FurnitureMapper.class), mock(RoomMapper.class),
                householdMemberMapper, activityLogMapper, spaceService, embeddingPort
        );

        ItemEntity takenItem = new ItemEntity();
        takenItem.setId(10L);
        takenItem.setHouseholdId(1001L);
        takenItem.setCompartmentId(10006L);
        takenItem.setName("家用剪刀与封箱胶带");
        takenItem.setTakenByUserId(3L);
        takenItem.setVersion(2);

        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(1001L);
        hh.setSnapshotVersion(12);

        when(itemMapper.selectById(10L)).thenReturn(takenItem);
        when(itemMapper.update(isNull(), any())).thenReturn(0);
        when(itemMapper.updateById(any(ItemEntity.class))).thenReturn(0);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of());
        when(householdMapper.selectById(1001L)).thenReturn(hh);

        assertThatThrownBy(() -> itemService.returnItem(1001L, 10L, 1L))
                .as("QA-BUG-007: returnItem must throw CONFLICT when optimistic lock update affects 0 rows")
                .isInstanceOf(BizException.class);
    }

    @Test
    void qaBug008_takeItemMustRejectAlreadyTakenItem() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        ActivityLogMapper activityLogMapper = mock(ActivityLogMapper.class);
        HouseholdMapper householdMapper = mock(HouseholdMapper.class);
        SpaceDomainService spaceService = new SpaceDomainService(
                householdMapper, householdMemberMapper, mock(UserMapper.class),
                mock(RoomMapper.class), mock(FurnitureMapper.class),
                compartmentMapper, itemMapper, activityLogMapper
        );
        EmbeddingPort embeddingPort = (hhId, text) -> new EmbeddingResult("mock", 1024, new float[1024]);
        ItemDomainService itemService = new ItemDomainService(
                itemMapper, compartmentMapper, mock(FurnitureMapper.class), mock(RoomMapper.class),
                householdMemberMapper, activityLogMapper, spaceService, embeddingPort
        );

        ItemEntity alreadyTaken = new ItemEntity();
        alreadyTaken.setId(10L);
        alreadyTaken.setHouseholdId(1001L);
        alreadyTaken.setCompartmentId(10006L);
        alreadyTaken.setName("家用剪刀与封箱胶带");
        alreadyTaken.setTakenByUserId(3L);
        alreadyTaken.setVersion(2);

        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(1001L);
        hh.setSnapshotVersion(12);

        when(itemMapper.selectById(10L)).thenReturn(alreadyTaken);
        when(itemMapper.updateById(any(ItemEntity.class))).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of());
        when(householdMapper.selectById(1001L)).thenReturn(hh);

        assertThatThrownBy(() -> itemService.takeItem(1001L, 10L, 1L))
                .as("QA-BUG-008: taking an already-taken item must throw CONFLICT instead of overwriting borrower")
                .isInstanceOf(BizException.class);
    }
}
