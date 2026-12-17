package com.stownest.api;

import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.controller.AiScanController;
import com.stownest.api.controller.ItemController;
import com.stownest.api.controller.SpaceController;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.FurnitureSharesDto;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.ItemDomainService.ItemEventAudience;
import com.stownest.domain.service.ItemDomainService.MutationResult;
import com.stownest.domain.service.SpaceDomainService;
import com.stownest.domain.service.SpaceDomainService.FurnitureAudience;
import com.stownest.domain.service.SpaceDomainService.FurnitureSharesUpdateResult;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PrivacySseAndControllerUnitTest {

    private static final long HH = 1001L;

    @AfterEach
    void cleanup() {
        HouseholdContext.clear();
    }

    @Test
    @DisplayName("HouseholdEventBroker#broadcastToUsers 仅投递给目标用户集合且不泄漏给未授权连接")
    void brokerBroadcastToUsersTargetsOnlyAuthorizedUsers() {
        Map<Long, List<String>> receivedByUser = new ConcurrentHashMap<>();
        HouseholdEventBroker broker = new HouseholdEventBroker() {
            private long seq = 0;

            @Override
            protected SseEmitter createEmitter() {
                long id = ++seq;
                return new SseEmitter(EMITTER_TIMEOUT_MS) {
                    @Override
                    public void send(SseEventBuilder builder) {
                        receivedByUser.computeIfAbsent(id, k -> new ArrayList<>())
                                .add(String.valueOf(builder.build()));
                    }
                };
            }
        };

        broker.subscribe(HH, 1L); // emitter 1 -> OWNER
        broker.subscribe(HH, 5L); // emitter 2 -> unshared VIEWER

        broker.broadcastToUsers(HH, Set.of(1L), "item-changed", Map.of("summary", "拿走了「绝密物品」"));

        assertThat(receivedByUser.get(1L)).hasSize(2); // connected + item-changed
        assertThat(receivedByUser.get(2L)).hasSize(1); // connected only
    }

    @Test
    @DisplayName("ItemController/SpaceController 针对受限柜定向推送且跨柜移动向部分可见者降级中性文案")
    void controllersRouteRestrictedSseEventsWithoutLeakingNames() {
        ItemDomainService itemService = mock(ItemDomainService.class);
        SpaceDomainService spaceService = mock(SpaceDomainService.class);
        HouseholdEventBroker broker = mock(HouseholdEventBroker.class);
        StowNestMetrics metrics = new StowNestMetrics(new SimpleMeterRegistry(), broker, "http://127.0.0.1:1");

        ItemController itemController = new ItemController(itemService, broker, metrics);
        SpaceController spaceController = new SpaceController(spaceService, broker);
        HouseholdContext.set(1L, HH, HouseholdRole.OWNER);

        // 1. move from restricted to household: fullUsers=[1,2], neutralUsers=[3]
        when(itemService.findItemFurnitureId(HH, 50L)).thenReturn(20L);
        when(itemService.findCompartmentFurnitureId(HH, 100L)).thenReturn(10L);
        when(itemService.moveItem(HH, 50L, 1L, 100L, 1)).thenReturn(new MutationResult(
                new ItemDto("50", HH, "100", "私密证件", "证件", "book", 1, (LocalDate) null, false, null, "我", 2, null),
                13, "我", "把「私密证件」从 保险箱 移到 客厅柜"
        ));
        when(itemService.resolveTransitionAudience(HH, 20L, 10L))
                .thenReturn(new ItemEventAudience(false, Set.of(1L, 2L), Set.of(3L)));

        itemController.move(HH, 50L, new ItemController.MoveItemRequest(100L, 1));

        verify(broker, never()).broadcast(eq(HH), eq("item-changed"), any());
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> fullCaptor = ArgumentCaptor.forClass(Map.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> neutralCaptor = ArgumentCaptor.forClass(Map.class);
        verify(broker).broadcastToUsers(eq(HH), eq(Set.of(1L, 2L)), eq("item-changed"), fullCaptor.capture());
        verify(broker).broadcastToUsers(eq(HH), eq(Set.of(3L)), eq("item-changed"), neutralCaptor.capture());
        assertThat(String.valueOf(fullCaptor.getValue().get("summary"))).contains("私密证件");
        assertThat(String.valueOf(neutralCaptor.getValue().get("summary"))).isEqualTo("物品清单已更新");

        // 2. deleteFurniture on restricted cabinet captures audience before delete
        when(spaceService.resolveFurnitureAudience(HH, 20L))
                .thenReturn(new FurnitureAudience(true, Set.of(1L, 2L)));
        when(spaceService.deleteFurniture(HH, 20L)).thenReturn(14);
        spaceController.deleteFurniture(HH, 20L);
        verify(broker, never()).broadcast(eq(HH), eq("space-changed"), any());
        verify(broker).broadcastToUsers(eq(HH), eq(Set.of(1L, 2L)), eq("space-changed"), any());

        // 3. PUT /shares sends neutral space-changed to affectedUserIds & rejects conflicting expectedVersion params
        assertThatThrownBy(() -> spaceController.updateFurnitureShares(
                HH, 20L, new SpaceController.UpdateFurnitureSharesRequest("RESTRICTED", List.of(2L), 12, 13)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        when(spaceService.updateFurnitureShares(HH, 20L, 1L, "RESTRICTED", List.of(2L), 12))
                .thenReturn(new FurnitureSharesUpdateResult(
                        new FurnitureSharesDto(20L, "RESTRICTED", List.of(2L), 15),
                        Set.of(1L, 2L, 3L)
                ));
        var shareResp = spaceController.updateFurnitureShares(
                HH, 20L, new SpaceController.UpdateFurnitureSharesRequest("RESTRICTED", List.of(2L), 12, null));
        assertThat(shareResp.data().snapshotVersion()).isEqualTo(15);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> shareSse = ArgumentCaptor.forClass(Map.class);
        verify(broker).broadcastToUsers(eq(HH), eq(Set.of(1L, 2L, 3L)), eq("space-changed"), shareSse.capture());
        assertThat(shareSse.getValue().get("summary")).isEqualTo("空间共享设置已更新");
    }

    @Test
    @DisplayName("AiScanController#photoScan 在消耗配额与调用视觉模型前以 403 FORBIDDEN 拦截受限格")
    void aiPhotoScanRejectsRestrictedCompartmentBeforeConsumingQuota() {
        VisionScanPort visionPort = mock(VisionScanPort.class);
        StowNestMetrics metrics = new StowNestMetrics(new SimpleMeterRegistry(), new HouseholdEventBroker(), "http://127.0.0.1:1");
        SpaceDomainService spaceService = mock(SpaceDomainService.class);
        RedisRateLimitService rateLimitService = mock(RedisRateLimitService.class);
        AiScanController controller = new AiScanController(visionPort, metrics, spaceService, rateLimitService);

        HouseholdContext.set(5L, HH, HouseholdRole.MEMBER);
        doThrow(new BizException(ErrorCode.FORBIDDEN, "无权访问该受限家具"))
                .when(spaceService).requireHouseholdCompartment(HH, 200L);

        assertThatThrownBy(() -> controller.photoScan(HH, new AiScanController.ScanBody(200L, null, null)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));

        verifyNoInteractions(rateLimitService, visionPort);
    }
}
