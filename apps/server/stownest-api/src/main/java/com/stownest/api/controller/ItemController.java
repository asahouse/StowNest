package com.stownest.api.controller;

import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.service.ItemDomainService;
import com.stownest.domain.service.ItemDomainService.BatchResult;
import com.stownest.domain.service.ItemDomainService.BatchRowCommand;
import com.stownest.domain.service.ItemDomainService.ItemEventAudience;
import com.stownest.domain.service.ItemDomainService.MutationResult;
import com.stownest.domain.service.ItemDomainService.SearchHitDto;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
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
import java.util.ArrayList;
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

    /**
     * 编辑物品请求体（P0-3 PKG-04 功能面 1）。
     *
     * <p>全部字段可选（null = 不改）：
     * <ul>
     *   <li>{@code name}/{@code category}：名称与归类；空白视为不改；</li>
     *   <li>{@code iconKey}：必须是 {@link com.stownest.domain.util.ItemIconKeys} 白名单内的键；
     *       非法值不改变现有图标（与入库时「回退派生」的口径分开，避免编辑把图标洗成派生值）；</li>
     *   <li>{@code quantity}：1~{@value ItemDomainService#MAX_ITEM_QUANTITY}；</li>
     *   <li>{@code expireDays}：过期天数，优先于 {@code expireAt}；{@code <= 0} 清除过期日；</li>
     *   <li>{@code compartmentId}：改到另一格（跨家具/房间均可，同屋企即可）；不传则不改格；
     *       专用跨格动作用 {@code POST /{itemId}/move}；</li>
     *   <li>{@code expectedVersion}：乐观锁；不匹配返回 {@code CONFLICT}(409)。</li>
     * </ul>
     */
    public record UpdateItemRequest(
            String name,
            String category,
            String iconKey,
            @Min(1) @Max(ItemDomainService.MAX_ITEM_QUANTITY) Integer quantity,
            Integer expireDays,
            LocalDate expireAt,
            @JsonDeserialize(using = StrictBooleanDeserializer.class) Boolean seasonal,
            Long compartmentId,
            @Min(1) Integer expectedVersion
    ) {
    }

    /** 跨格移动请求体（P0-3 PKG-04 功能面 2）。 */
    public record MoveItemRequest(
            @NotNull Long targetCompartmentId,
            @Min(1) Integer expectedVersion
    ) {
    }

    /**
     * 批量入库的单行（P0-3 PKG-04 功能面 4）。
     *
     * <p><b>刻意不加 Bean Validation</b>：批量场景要求「部分失败要逐条可见」，
     * 行内字段合法性由 {@code ItemDomainService#createItemsBatch} 逐行校验并逐行返回失败原因；
     * 若在这里用 {@code @Valid}，一行写坏会让整批 400，端侧拿不到哪条成功、哪条失败。
     */
    public record BatchItemRowRequest(
            Long compartmentId,
            String name,
            String category,
            Integer expireDays,
            LocalDate expireAt,
            Boolean seasonal,
            String photoObjectKey,
            String iconKey,
            Integer quantity
    ) {
    }

    /** 批量入库请求体：1~{@value ItemDomainService#MAX_BATCH_ROWS} 行。 */
    public record BatchCreateRequest(
            @NotNull @Size(min = 1, max = ItemDomainService.MAX_BATCH_ROWS)
            List<BatchItemRowRequest> rows
    ) {
    }

    @Operation(summary = "查询屋企物品清单（支持 filter=all|expiry|seasonal|taken）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping
    public ApiResponse<List<ItemDto>> list(
            @PathVariable Long householdId,
            @RequestParam(defaultValue = "all") String filter) {
        return ApiResponse.ok(itemDomainService.listItems(householdId, filter, HouseholdContext.requireUserId()));
    }

    @Operation(summary = "关键词模糊 + pgvector 语义混合寻物")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @Trace(operationName = "HybridItemSearch")
    @org.apache.skywalking.apm.toolkit.trace.Tag(key = "householdId", value = "arg[0]")
    @GetMapping("/search")
    public ApiResponse<List<SearchHitDto>> search(
            @PathVariable Long householdId,
            @RequestParam String q) {
        return ApiResponse.ok(itemDomainService.searchItems(householdId, q, HouseholdContext.requireUserId()));
    }

    @Operation(summary = "按 ID 读取单条物品详情（受限柜无权返回 403，不存在或跨屋企返回 404）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/{itemId}")
    public ApiResponse<ItemDto> getItem(
            @PathVariable Long householdId,
            @PathVariable Long itemId) {
        return ApiResponse.ok(itemDomainService.getItem(householdId, itemId, HouseholdContext.requireUserId()));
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
        Long targetFurId = itemDomainService.findCompartmentFurnitureId(householdId, req.compartmentId());
        broadcastItemChange(householdId, res, itemDomainService.resolveSingleFurnitureAudience(householdId, targetFurId));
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
        Long targetFurId = itemDomainService.findCompartmentFurnitureId(
                householdId, parseIdOrNull(res.item() != null ? res.item().compartmentId() : null));
        broadcastItemChange(householdId, res, itemDomainService.resolveSingleFurnitureAudience(householdId, targetFurId));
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
        Long targetFurId = itemDomainService.findCompartmentFurnitureId(
                householdId, parseIdOrNull(res.item() != null ? res.item().compartmentId() : null));
        broadcastItemChange(householdId, res, itemDomainService.resolveSingleFurnitureAudience(householdId, targetFurId));
        return ApiResponse.ok(res);
    }

    @Operation(summary = "编辑物品：名称/图标/数量/过期天数/归类（MEMBER 及以上）")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PutMapping("/{itemId}")
    public ApiResponse<MutationResult> update(
            @PathVariable Long householdId,
            @PathVariable Long itemId,
            @Valid @RequestBody UpdateItemRequest req) {
        Long fromFurId = itemDomainService.findItemFurnitureId(householdId, itemId);
        MutationResult res = itemDomainService.updateItem(
                householdId,
                itemId,
                HouseholdContext.requireUserId(),
                req.name(),
                req.category(),
                req.expireAt(),
                req.seasonal(),
                req.compartmentId(),
                req.expectedVersion(),
                req.iconKey(),
                req.quantity(),
                req.expireDays()
        );
        metrics.recordItemMutation("update");
        Long toFurId = itemDomainService.findCompartmentFurnitureId(
                householdId, parseIdOrNull(res.item() != null ? res.item().compartmentId() : null));
        broadcastItemChange(householdId, res, itemDomainService.resolveTransitionAudience(householdId, fromFurId, toFurId));
        return ApiResponse.ok(res);
    }

    @Operation(summary = "跨格移动物品（含跨家具、跨房间）")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PostMapping("/{itemId}/move")
    public ApiResponse<MutationResult> move(
            @PathVariable Long householdId,
            @PathVariable Long itemId,
            @Valid @RequestBody MoveItemRequest req) {
        Long fromFurId = itemDomainService.findItemFurnitureId(householdId, itemId);
        MutationResult res = itemDomainService.moveItem(
                householdId,
                itemId,
                HouseholdContext.requireUserId(),
                req.targetCompartmentId(),
                req.expectedVersion()
        );
        metrics.recordItemMutation("move");
        Long toFurId = itemDomainService.findCompartmentFurnitureId(householdId, req.targetCompartmentId());
        broadcastItemChange(householdId, res, itemDomainService.resolveTransitionAudience(householdId, fromFurId, toFurId));
        return ApiResponse.ok(res);
    }

    @Operation(summary = "批量入库（部分失败逐条返回成败与原因）")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @PostMapping("/batch")
    public ApiResponse<BatchResult> createBatch(
            @PathVariable Long householdId,
            @Valid @RequestBody BatchCreateRequest req) {
        List<BatchRowCommand> rows = req.rows().stream()
                .map(row -> new BatchRowCommand(
                        row.compartmentId(),
                        row.name(),
                        row.category(),
                        row.expireDays(),
                        row.expireAt(),
                        row.seasonal(),
                        row.photoObjectKey(),
                        row.iconKey(),
                        row.quantity()
                ))
                .toList();
        BatchResult res = itemDomainService.createItemsBatch(
                householdId, HouseholdContext.requireUserId(), rows
        );
        metrics.recordItemMutation("batch");
        if (res.succeeded() > 0) {
            List<Long> succeededCompartmentIds = new ArrayList<>();
            if (res.rows() != null) {
                for (var rowRes : res.rows()) {
                    if (rowRes.success() && rowRes.index() >= 0 && rowRes.index() < rows.size()) {
                        succeededCompartmentIds.add(rows.get(rowRes.index()).compartmentId());
                    }
                }
            }
            ItemEventAudience audience = itemDomainService.resolveBatchAudience(householdId, succeededCompartmentIds);
            broadcastAudiencePayload(householdId, audience, res.snapshotVersion(), res.actorName(), res.summary());
        }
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
        Long targetFurId = itemDomainService.findCompartmentFurnitureId(
                householdId, parseIdOrNull(res.item() != null ? res.item().compartmentId() : null));
        broadcastItemChange(householdId, res, itemDomainService.resolveSingleFurnitureAudience(householdId, targetFurId));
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
        Long targetFurId = itemDomainService.findCompartmentFurnitureId(
                householdId, parseIdOrNull(res.item() != null ? res.item().compartmentId() : null));
        broadcastItemChange(householdId, res, itemDomainService.resolveSingleFurnitureAudience(householdId, targetFurId));
        return ApiResponse.ok(res);
    }

    private void broadcastItemChange(Long householdId, MutationResult res, ItemEventAudience audience) {
        broadcastAudiencePayload(householdId, audience, res.snapshotVersion(), res.actorName(), res.summary());
    }

    private void broadcastAudiencePayload(
            Long householdId,
            ItemEventAudience audience,
            int snapshotVersion,
            String actorName,
            String summary
    ) {
        if (audience == null || audience.householdWide()) {
            eventBroker.broadcast(householdId, "item-changed", Map.of(
                    "householdId", householdId,
                    "snapshotVersion", snapshotVersion,
                    "actorName", actorName,
                    "summary", summary
            ));
            return;
        }
        if (!audience.fullUsers().isEmpty()) {
            eventBroker.broadcastToUsers(householdId, audience.fullUsers(), "item-changed", Map.of(
                    "householdId", householdId,
                    "snapshotVersion", snapshotVersion,
                    "actorName", actorName,
                    "summary", summary
            ));
        }
        if (!audience.neutralUsers().isEmpty()) {
            eventBroker.broadcastToUsers(householdId, audience.neutralUsers(), "item-changed", Map.of(
                    "householdId", householdId,
                    "snapshotVersion", snapshotVersion,
                    "actorName", actorName,
                    "summary", "物品清单已更新"
            ));
        }
    }

    private static Long parseIdOrNull(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }
}
