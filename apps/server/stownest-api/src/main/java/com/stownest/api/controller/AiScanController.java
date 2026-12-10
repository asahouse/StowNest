package com.stownest.api.controller;

import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.auth.service.RedisRateLimitService.AiQuotaDecision;
import com.stownest.auth.service.RedisRateLimitService.AiQuotaStatus;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.service.SpaceDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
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
    private final SpaceDomainService spaceDomainService;
    private final RedisRateLimitService rateLimitService;

    public AiScanController(
            VisionScanPort visionScanPort,
            StowNestMetrics metrics,
            SpaceDomainService spaceDomainService,
            RedisRateLimitService rateLimitService
    ) {
        this.visionScanPort = visionScanPort;
        this.metrics = metrics;
        this.spaceDomainService = spaceDomainService;
        this.rateLimitService = rateLimitService;
    }

    public record ScanBody(
            @NotNull Long compartmentId,
            String imageUrl,
            String hintText
    ) {
    }

    @Operation(summary = "查询当前屋企今日 AI 识物配额与剩余次数")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping("/quota")
    public ApiResponse<AiQuotaStatus> quota(@PathVariable Long householdId) {
        return ApiResponse.ok(rateLimitService.getAiDailyQuota(householdId));
    }

    @Operation(summary = "识别抽屉俯拍照，返回纯业务 DTO 候选物品清单")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @Trace(operationName = "AiPhotoScan")
    @org.apache.skywalking.apm.toolkit.trace.Tag(key = "householdId", value = "arg[0]")
    @PostMapping("/photo-scan")
    public ResponseEntity<ApiResponse<PhotoScanResult>> photoScan(
            @PathVariable Long householdId,
            @Valid @RequestBody ScanBody body) {
        Long userId = HouseholdContext.requireUserId();
        spaceDomainService.requireHouseholdCompartment(householdId, body.compartmentId());

        AiQuotaDecision decision = rateLimitService.consumeAiPhotoScan(householdId, userId);
        if (!decision.allowed()) {
            metrics.recordAiRateLimited(decision.rejectReason());
            if ("daily".equals(decision.rejectReason())) {
                throw new RateLimitException(
                        ErrorCode.AI_QUOTA_DAILY_EXHAUSTED,
                        ErrorCode.AI_QUOTA_DAILY_EXHAUSTED.defaultMessage(),
                        decision.retryAfterSeconds(),
                        0,
                        0
                );
            }
            throw new RateLimitException(
                    ErrorCode.AI_RATE_LIMIT_MINUTE,
                    ErrorCode.AI_RATE_LIMIT_MINUTE.defaultMessage(),
                    decision.retryAfterSeconds(),
                    0,
                    decision.dailyRemaining()
            );
        }

        long startNs = System.nanoTime();
        PhotoScanRequest req = new PhotoScanRequest(
                householdId,
                userId,
                body.compartmentId(),
                body.imageUrl(),
                body.hintText()
        );
        PhotoScanResult result = visionScanPort.scanCompartmentPhoto(req);
        long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
        metrics.recordAiScan(result.provider(), elapsedMs);

        return ResponseEntity.ok()
                .header("X-RateLimit-Remaining", String.valueOf(decision.minuteRemaining()))
                .header("X-RateLimit-Daily-Remaining", String.valueOf(decision.dailyRemaining()))
                .body(ApiResponse.ok(result));
    }
}
