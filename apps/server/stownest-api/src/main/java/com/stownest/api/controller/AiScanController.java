package com.stownest.api.controller;

import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "AI Scan", description = "AI 拍照识物入库接口（经 stownest-ai-spi 隔离调用）")
@RestController
@RequestMapping("/api/v1/households/{householdId}/ai")
public class AiScanController {

    private final VisionScanPort visionScanPort;
    private final StowNestMetrics metrics;

    public AiScanController(VisionScanPort visionScanPort, StowNestMetrics metrics) {
        this.visionScanPort = visionScanPort;
        this.metrics = metrics;
    }

    public record ScanBody(
            @NotNull Long compartmentId,
            String imageUrl,
            String hintText
    ) {}

    @Operation(summary = "识别抽屉俯拍照，返回纯业务 DTO 候选物品清单")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @Trace(operationName = "AiPhotoScan")
    @org.apache.skywalking.apm.toolkit.trace.Tag(key = "householdId", value = "arg[0]")
    @PostMapping("/photo-scan")
    public ApiResponse<PhotoScanResult> photoScan(
            @PathVariable Long householdId,
            @Valid @RequestBody ScanBody body) {
        long startNs = System.nanoTime();
        PhotoScanRequest req = new PhotoScanRequest(
                householdId,
                HouseholdContext.requireUserId(),
                body.compartmentId(),
                body.imageUrl(),
                body.hintText()
        );
        PhotoScanResult result = visionScanPort.scanCompartmentPhoto(req);
        long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
        metrics.recordAiScan(result.provider(), elapsedMs);
        return ApiResponse.ok(result);
    }
}
