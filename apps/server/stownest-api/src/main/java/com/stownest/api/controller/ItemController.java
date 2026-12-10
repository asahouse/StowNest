package com.stownest.api.controller;

import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.ItemDomainService.MutationResult;
import com.stownest.domain.service.ItemDomainService.SearchHitDto;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.annotation.JsonDeserialize;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@Tag(name = "Items", description = "物品管理、关键词+向量混合寻物与拿取状态")
@RestController
@RequestMapping("/api/v1/households/{householdId}/items")
public class ItemController {

    private final ItemDomainService itemDomainService;
    private final HouseholdEventBroker eventBroker;
    private final StowNestMetrics metrics;

    public ItemController(
            ItemDomainService itemDomainService,
            HouseholdEventBroker eventBroker,
            StowNestMetrics metrics
    ) {
        this.itemDomainService = itemDomainService;
        this.eventBroker = eventBroker;
        this.metrics = metrics;
    }

    /**
     * 入库请求体。
     *
     * <p>{@code seasonal} 使用可空包装类型 {@code Boolean} 并由 {@link StrictBooleanDeserializer} 严格反序列化：
     * 字段缺失或显式 {@code null} 一律按 {@code false} 落库（见 {@code ItemDomainService#createItem}），
     * 字符串 {@code "true"}/{@code ""}、数字 {@code 1}/{@code 0} 等形态不再被静默接受，统一返回 400。
     * 不使用 primitive {@code boolean}，避免「缺省」与「显式 false」在 Jackson 3 标量强制转换下无法区分。
     *
     * <p>扫描结果字段（P0-1 OBS-1/OBS-2，均为可选，旧客户端不传即行为不变）：
     * <ul>
     *   <li>{@code iconKey}：物品图标键，仅接受 {@link com.stownest.domain.util.ItemIconKeys} 白名单内的键
     *       （20 核键 + 17 扩展键，与前端 {@code itemIconRegistry.ts} 同源）；null/缺省/非法值一律回退到
     *       既有派生规则 {@code expireAt != null ? 'sparkles' : 'package'}，非法值不抛错、不 500。</li>
     *   <li>{@code quantity}：数量，缺省 {@code 1}；必须是 1~{@value com.stownest.domain.service.ItemDomainService#MAX_ITEM_QUANTITY}
     *       的正整数，越界/非整数由 Bean Validation 返回既有错误码 {@code BAD_REQUEST}(400)，不会落到 500。</li>
     * </ul>
     */
    public record CreateItemRequest(
            @NotNull Long compartmentId,
            @NotBlank String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            @JsonDeserialize(using = StrictBooleanDeserializer.class) Boolean seasonal,
            String photoObjectKey,
            String iconKey,
            @Min(1) @Max(ItemDomainService.MAX_ITEM_QUANTITY) Integer quantity
    ) {
        public CreateItemRequest(
                Long compartmentId,
                String name,
                String category,
                Integer expireDays,
                LocalDate expireAt,
                Boolean seasonal
        ) {
            this(compartmentId, name, category, expireDays, expireAt, seasonal, null, null, null);
        }
    }

    public record ItemVersionRequest(@Min(1) Integer expectedVersion) {}

    public record UpdateItemPhotoRequest(@NotBlank String photoObjectKey) {}

    @Operation(summary = "查询屋企物品清单（支持 filter=all|expiry|seasonal|taken）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping
    public ApiResponse<List<ItemDto>> list(
            @PathVariable Long householdId,
            @RequestParam(defaultValue = "all") String filter) {
        return ApiResponse.ok(itemDomainService.listItems(householdId, filter));
    }

    @Operation(summary = "关键词模糊 + pgvector 语义混合寻物")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @Trace(operationName = "HybridItemSearch")
    @org.apache.skywalking.apm.toolkit.trace.Tag(key = "householdId", value = "arg[0]")
    @GetMapping("/search")
    public ApiResponse<List<SearchHitDto>> search(
            @PathVariable Long householdId,
            @RequestParam String q) {
        return ApiResponse.ok(itemDomainService.searchItems(householdId, q));
    }

    @Operation(summary = "入库新物品（MEMBER 及以上角色）")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PostMapping
    public ApiResponse<MutationResult> create(
            @PathVariable Long householdId,
            @Valid @RequestBody CreateItemRequest req) {
        MutationResult res = itemDomainService.createItem(
                householdId,
                HouseholdContext.requireUserId(),
                req.compartmentId(),
                req.name(),
                req.category(),
                req.expireDays(),
                req.expireAt(),
                req.seasonal(),
                req.photoObjectKey(),
                req.iconKey(),
                req.quantity()
        );
        metrics.recordItemMutation("add");
        broadcastItemChange(householdId, res);
        return ApiResponse.ok(res);
    }

    @Operation(summary = "更新物品关联照片并转正媒体对象")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PutMapping("/{itemId}/photo")
    public ApiResponse<MutationResult> updatePhoto(
            @PathVariable Long householdId,
            @PathVariable Long itemId,
            @Valid @RequestBody UpdateItemPhotoRequest req) {
        MutationResult res = itemDomainService.updateItemPhoto(
                householdId, itemId, HouseholdContext.requireUserId(), req.photoObjectKey()
        );
        metrics.recordItemMutation("update_photo");
        broadcastItemChange(householdId, res);
        return ApiResponse.ok(res);
    }

    @Operation(summary = "删除物品并标记关联媒体为 72h 宽限期 DELETED")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @DeleteMapping("/{itemId}")
    public ApiResponse<MutationResult> delete(
            @PathVariable Long householdId,
            @PathVariable Long itemId) {
        MutationResult res = itemDomainService.deleteItem(
                householdId, itemId, HouseholdContext.requireUserId()
        );
        metrics.recordItemMutation("delete");
        broadcastItemChange(householdId, res);
        return ApiResponse.ok(res);
    }

    @Operation(summary = "标记「我拿走了」")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PostMapping("/{itemId}/take")
    public ApiResponse<MutationResult> take(
            @PathVariable Long householdId,
            @PathVariable Long itemId,
            @Valid @RequestBody(required = false) ItemVersionRequest req) {
        Integer expectedVersion = req != null ? req.expectedVersion() : null;
        MutationResult res = itemDomainService.takeItem(
                householdId, itemId, HouseholdContext.requireUserId(), expectedVersion
        );
        metrics.recordItemMutation("take");
        broadcastItemChange(householdId, res);
        return ApiResponse.ok(res);
    }

    @Operation(summary = "标记「已放回原位」")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PostMapping("/{itemId}/return")
    public ApiResponse<MutationResult> returnItem(
            @PathVariable Long householdId,
            @PathVariable Long itemId,
            @Valid @RequestBody(required = false) ItemVersionRequest req) {
        Integer expectedVersion = req != null ? req.expectedVersion() : null;
        MutationResult res = itemDomainService.returnItem(
                householdId, itemId, HouseholdContext.requireUserId(), expectedVersion
        );
        metrics.recordItemMutation("return");
        broadcastItemChange(householdId, res);
        return ApiResponse.ok(res);
    }

    private void broadcastItemChange(Long householdId, MutationResult res) {
        eventBroker.broadcast(householdId, "item-changed", Map.of(
                "householdId", householdId,
                "snapshotVersion", res.snapshotVersion(),
                "actorName", res.actorName(),
                "summary", res.summary()
        ));
    }
}
