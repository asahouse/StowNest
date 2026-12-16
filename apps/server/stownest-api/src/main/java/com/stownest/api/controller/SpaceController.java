package com.stownest.api.controller;

import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.FurnitureSharesDto;
import com.stownest.domain.dto.SpaceDtos.HouseholdSnapshotDto;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.service.SpaceDomainService;
import com.stownest.domain.service.SpaceDomainService.FurnitureAudience;
import com.stownest.domain.service.SpaceDomainService.FurnitureSharesUpdateResult;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

@Tag(name = "Space", description = "3D 空间快照与 5 层空间结构编辑")
@RestController
@RequestMapping("/api/v1/households/{householdId}")
public class SpaceController {

    private final SpaceDomainService spaceDomainService;
    private final HouseholdEventBroker eventBroker;

    public SpaceController(SpaceDomainService spaceDomainService, HouseholdEventBroker eventBroker) {
        this.spaceDomainService = spaceDomainService;
        this.eventBroker = eventBroker;
    }

    public record CreateRoomRequest(
            @NotBlank String name,
            BigDecimal widthM,
            BigDecimal depthM,
            String layoutSource
    ) {}
    public record UpdateRoomRequest(
            String name,
            BigDecimal widthM,
            BigDecimal depthM,
            String layoutSource
    ) {}
    public record ReorderRoomsRequest(@NotEmpty List<Long> roomIds) {}
    public record CreateFurnitureRequest(
            @NotBlank String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource
    ) {}
    public record UpdateFurnitureRequest(
            String name,
            String shortName,
            List<Double> pos,
            List<Double> size,
            Integer rotationY,
            String layoutSource
    ) {}
    public record CreateCompartmentRequest(
            @NotBlank String name,
            String kind,
            List<Double> localOffset,
            List<Double> size,
            List<Double> slideDir
    ) {}
    public record UpdateCompartmentRequest(
            String name,
            String kind,
            List<Double> localOffset,
            List<Double> size,
            List<Double> slideDir,
            Integer sortOrder
    ) {}
    public record ReorderCompartmentsRequest(@NotEmpty List<Long> compartmentIds) {}
    public record UpdateFurnitureSharesRequest(
            String visibility,
            List<Long> sharedMemberIds,
            @Min(1) Integer expectedSnapshotVersion,
            @Min(1) Integer expectedVersion
    ) {}

    @Operation(summary = "获取指定屋企的整屋 5 层 3D 快照")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/snapshot")
    public ApiResponse<HouseholdSnapshotDto> snapshot(@PathVariable Long householdId) {
        HouseholdContext.Snapshot ctx = HouseholdContext.current().orElseThrow();
        return ApiResponse.ok(spaceDomainService.getSnapshot(householdId, ctx.userId(), ctx.role()));
    }

    @Operation(summary = "新增房间（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/rooms")
    public ApiResponse<RoomEntity> createRoom(
            @PathVariable Long householdId,
            @Valid @RequestBody CreateRoomRequest req) {
        var created = spaceDomainService.createRoomWithVersion(
                householdId, req.name(), req.widthM(), req.depthM(), req.layoutSource());
        RoomEntity room = created.room();
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "roomId", room.getId(),
                "snapshotVersion", created.snapshotVersion(),
                "summary", "新增房间「" + room.getName() + "」"
        ));
        return ApiResponse.ok(room);
    }

    @Operation(summary = "更新房间名称 / 尺寸（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PatchMapping("/rooms/{roomId}")
    public ApiResponse<RoomEntity> updateRoom(
            @PathVariable Long householdId,
            @PathVariable Long roomId,
            @Valid @RequestBody UpdateRoomRequest req) {
        var updated = spaceDomainService.updateRoom(
                householdId, roomId, req.name(), req.widthM(), req.depthM(), req.layoutSource());
        RoomEntity room = updated.room();
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "roomId", room.getId(),
                "snapshotVersion", updated.snapshotVersion(),
                "summary", "更新房间「" + room.getName() + "」"
        ));
        return ApiResponse.ok(room);
    }

    @Operation(summary = "重排房间顺序（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PatchMapping("/rooms/reorder")
    public ApiResponse<Map<String, Object>> reorderRooms(
            @PathVariable Long householdId,
            @Valid @RequestBody ReorderRoomsRequest req) {
        int snapshotVersion = spaceDomainService.reorderRooms(householdId, req.roomIds());
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "snapshotVersion", snapshotVersion,
                "summary", "重排房间顺序"
        ));
        return ApiResponse.ok(Map.of("snapshotVersion", snapshotVersion));
    }

    /** 删除房间：家具、抽屉与物品由数据库外键级联清理，前端刷新快照即可，不会留下孤儿。 */
    @Operation(summary = "删除房间（级联家具 / 抽屉 / 物品，需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @DeleteMapping("/rooms/{roomId}")
    public ApiResponse<Map<String, Object>> deleteRoom(
            @PathVariable Long householdId,
            @PathVariable Long roomId) {
        int snapshotVersion = spaceDomainService.deleteRoom(householdId, roomId);
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "roomId", roomId,
                "snapshotVersion", snapshotVersion,
                "summary", "删除房间"
        ));
        return ApiResponse.ok(Map.of("deletedRoomId", roomId, "snapshotVersion", snapshotVersion));
    }

    @Operation(summary = "在房间内放置参数化家具并生成默认抽屉（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/rooms/{roomId}/furnitures")
    public ApiResponse<FurnitureEntity> createFurniture(
            @PathVariable Long householdId,
            @PathVariable Long roomId,
            @Valid @RequestBody CreateFurnitureRequest req) {
        var created = spaceDomainService.createFurnitureWithVersion(
                householdId, roomId, req.name(), req.shortName(), req.templateType(), req.pos(), req.size(),
                req.rotationY(), req.layoutSource(), HouseholdContext.requireUserId()
        );
        FurnitureEntity fur = created.furniture();
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "furnitureId", fur.getId(),
                "snapshotVersion", created.snapshotVersion(),
                "summary", "添加家具「" + fur.getShortName() + "」"
        ));
        return ApiResponse.ok(fur);
    }

    @Operation(summary = "更新家具名称 / 尺寸 / 坐标 / 旋转角（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PatchMapping("/furnitures/{furnitureId}")
    public ApiResponse<FurnitureEntity> updateFurniture(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId,
            @Valid @RequestBody UpdateFurnitureRequest req) {
        var updated = spaceDomainService.updateFurniture(
                householdId, furnitureId, req.name(), req.shortName(), req.pos(), req.size(), req.rotationY(),
                req.layoutSource()
        );
        FurnitureEntity fur = updated.furniture();
        FurnitureAudience audience = spaceDomainService.resolveFurnitureAudience(householdId, fur.getId());
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "furnitureId", fur.getId(),
                "snapshotVersion", updated.snapshotVersion(),
                "summary", "更新家具「" + fur.getShortName() + "」"
        ));
        return ApiResponse.ok(fur);
    }

    @Operation(summary = "删除家具（级联抽屉 / 物品，需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @DeleteMapping("/furnitures/{furnitureId}")
    public ApiResponse<Map<String, Object>> deleteFurniture(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId) {
        FurnitureAudience audience = spaceDomainService.resolveFurnitureAudience(householdId, furnitureId);
        int snapshotVersion = spaceDomainService.deleteFurniture(householdId, furnitureId);
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "furnitureId", furnitureId,
                "snapshotVersion", snapshotVersion,
                "summary", "删除家具"
        ));
        return ApiResponse.ok(Map.of("deletedFurnitureId", furnitureId, "snapshotVersion", snapshotVersion));
    }

    @Operation(summary = "为家具新增抽屉 / 隔层（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/furnitures/{furnitureId}/compartments")
    public ApiResponse<CompartmentEntity> createCompartment(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId,
            @Valid @RequestBody CreateCompartmentRequest req) {
        CompartmentEntity comp = spaceDomainService.createCompartment(
                householdId, furnitureId, req.name(), req.kind(), req.localOffset(), req.size(), req.slideDir()
        );
        FurnitureAudience audience = spaceDomainService.resolveFurnitureAudience(householdId, furnitureId);
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "furnitureId", furnitureId,
                "compartmentId", comp.getId(),
                "snapshotVersion", spaceDomainService.getSnapshotVersion(householdId),
                "summary", "新增抽屉「" + comp.getName() + "」"
        ));
        return ApiResponse.ok(comp);
    }

    @Operation(summary = "更新抽屉 / 隔层名称、尺寸与顺序（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PatchMapping("/compartments/{compartmentId}")
    public ApiResponse<CompartmentEntity> updateCompartment(
            @PathVariable Long householdId,
            @PathVariable Long compartmentId,
            @Valid @RequestBody UpdateCompartmentRequest req) {
        CompartmentEntity comp = spaceDomainService.updateCompartment(
                householdId, compartmentId, req.name(), req.kind(), req.localOffset(), req.size(),
                req.slideDir(), req.sortOrder()
        );
        FurnitureAudience audience = spaceDomainService.resolveFurnitureAudience(householdId, comp.getFurnitureId());
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "furnitureId", comp.getFurnitureId(),
                "compartmentId", comp.getId(),
                "snapshotVersion", spaceDomainService.getSnapshotVersion(householdId),
                "summary", "更新抽屉「" + comp.getName() + "」"
        ));
        return ApiResponse.ok(comp);
    }

    @Operation(summary = "删除抽屉（级联该抽屉下物品，需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @DeleteMapping("/compartments/{compartmentId}")
    public ApiResponse<Map<String, Object>> deleteCompartment(
            @PathVariable Long householdId,
            @PathVariable Long compartmentId) {
        FurnitureAudience audience = spaceDomainService.resolveCompartmentAudience(householdId, compartmentId);
        int snapshotVersion = spaceDomainService.deleteCompartment(householdId, compartmentId);
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "compartmentId", compartmentId,
                "snapshotVersion", snapshotVersion,
                "summary", "删除抽屉"
        ));
        return ApiResponse.ok(Map.of("deletedCompartmentId", compartmentId, "snapshotVersion", snapshotVersion));
    }

    @Operation(summary = "重排单件家具的抽屉顺序（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PatchMapping("/furnitures/{furnitureId}/compartments/reorder")
    public ApiResponse<Map<String, Object>> reorderCompartments(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId,
            @Valid @RequestBody ReorderCompartmentsRequest req) {
        int snapshotVersion = spaceDomainService.reorderCompartments(householdId, furnitureId, req.compartmentIds());
        FurnitureAudience audience = spaceDomainService.resolveFurnitureAudience(householdId, furnitureId);
        broadcastSpaceChange(householdId, audience, Map.of(
                "householdId", householdId,
                "furnitureId", furnitureId,
                "snapshotVersion", snapshotVersion,
                "summary", "重排抽屉顺序"
        ));
        return ApiResponse.ok(Map.of("snapshotVersion", snapshotVersion));
    }

    @Operation(summary = "查询单柜隐私可见性与共享成员白名单（OWNER/ADMIN 或家具创建者）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/furnitures/{furnitureId}/shares")
    public ApiResponse<FurnitureSharesDto> getFurnitureShares(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId) {
        return ApiResponse.ok(spaceDomainService.getFurnitureShares(
                householdId, furnitureId, HouseholdContext.requireUserId()));
    }

    @Operation(summary = "设置单柜隐私可见性与共享成员白名单（OWNER/ADMIN 或家具创建者）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @PutMapping("/furnitures/{furnitureId}/shares")
    public ApiResponse<FurnitureSharesDto> updateFurnitureShares(
            @PathVariable Long householdId,
            @PathVariable Long furnitureId,
            @Valid @RequestBody UpdateFurnitureSharesRequest req) {
        if (req.expectedSnapshotVersion() != null
                && req.expectedVersion() != null
                && !req.expectedSnapshotVersion().equals(req.expectedVersion())) {
            throw new BizException(ErrorCode.BAD_REQUEST, "expectedSnapshotVersion 与 expectedVersion 不一致");
        }
        Integer expectedVer = req.expectedSnapshotVersion() != null
                ? req.expectedSnapshotVersion()
                : req.expectedVersion();
        FurnitureSharesUpdateResult result = spaceDomainService.updateFurnitureShares(
                householdId,
                furnitureId,
                HouseholdContext.requireUserId(),
                req.visibility(),
                req.sharedMemberIds(),
                expectedVer
        );
        if (!result.affectedUserIds().isEmpty()) {
            eventBroker.broadcastToUsers(householdId, result.affectedUserIds(), "space-changed", Map.of(
                    "householdId", householdId,
                    "snapshotVersion", result.shares().snapshotVersion(),
                    "summary", "空间共享设置已更新"
            ));
        }
        return ApiResponse.ok(result.shares());
    }

    private void broadcastSpaceChange(Long householdId, FurnitureAudience audience, Map<String, Object> payload) {
        if (audience == null || !audience.restricted()) {
            eventBroker.broadcast(householdId, "space-changed", payload);
            return;
        }
        if (!audience.visibleUserIds().isEmpty()) {
            eventBroker.broadcastToUsers(householdId, audience.visibleUserIds(), "space-changed", payload);
        }
    }
}
