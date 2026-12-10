package com.stownest.api.controller;

import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSnapshotDto;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.service.SpaceDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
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

    public record CreateRoomRequest(@NotBlank String name, BigDecimal widthM, BigDecimal depthM) {}
    public record CreateFurnitureRequest(
            @NotBlank String name,
            String shortName,
            String templateType,
            List<Double> pos,
            List<Double> size
    ) {}

    @Operation(summary = "获取指定屋企的整屋 5 层 3D 快照")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/snapshot")
    public ApiResponse<HouseholdSnapshotDto> snapshot(@PathVariable Long householdId) {
        HouseholdContext.Snapshot ctx = HouseholdContext.current().orElseThrow();
        return ApiResponse.ok(spaceDomainService.getSnapshot(householdId, ctx.role()));
    }

    @Operation(summary = "新增房间（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/rooms")
    public ApiResponse<RoomEntity> createRoom(
            @PathVariable Long householdId,
            @Valid @RequestBody CreateRoomRequest req) {
        var created = spaceDomainService.createRoomWithVersion(householdId, req.name(), req.widthM(), req.depthM());
        RoomEntity room = created.room();
        eventBroker.broadcast(householdId, "space-changed", Map.of(
                "householdId", householdId,
                "roomId", room.getId(),
                "snapshotVersion", created.snapshotVersion(),
                "summary", "新增房间「" + room.getName() + "」"
        ));
        return ApiResponse.ok(room);
    }

    @Operation(summary = "在房间内放置参数化家具并生成默认抽屉（需 ADMIN 及以上）")
    @RequireHouseholdRole(HouseholdRole.ADMIN)
    @PostMapping("/rooms/{roomId}/furnitures")
    public ApiResponse<FurnitureEntity> createFurniture(
            @PathVariable Long householdId,
            @PathVariable Long roomId,
            @Valid @RequestBody CreateFurnitureRequest req) {
        var created = spaceDomainService.createFurnitureWithVersion(
                householdId, roomId, req.name(), req.shortName(), req.templateType(), req.pos(), req.size()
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
}
