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
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.service.SpaceDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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

    private static final Logger log = LoggerFactory.getLogger(AiScanController.class);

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
        PhotoScanResult result = callVisionProvider(req);
        long elapsedMs = (System.nanoTime() - startNs) / 1_000_000L;
        metrics.recordAiScan(result.provider(), elapsedMs);

        return ResponseEntity.ok()
                .header("X-RateLimit-Remaining", String.valueOf(decision.minuteRemaining()))
                .header("X-RateLimit-Daily-Remaining", String.valueOf(decision.dailyRemaining()))
                .body(ApiResponse.ok(result));
    }

    /**
     * 经 SPI 单一接缝调用视觉供应商，并把「未配置供应商 / 供应商不可达」收敛为契约内的降级响应。
     *
     * <p>为什么在这里兜：{@code 04-api-contract} 与前端的降级分支（{@code PhotoScanModal} 的
     * {@code service_unavailable}）约定的语义是 {@code 503 AI_SERVICE_UNAVAILABLE}。若让供应商异常裸奔到
     * {@code GlobalExceptionHandler} 的兜底分支，客户端会收到 {@code 500 INTERNAL_ERROR}（用户看到「系统繁忙」
     * 而不是「AI 暂不可用，可手动录入」），且日志会整段打印供应商堆栈。
     *
     * <p>日志只记录适配器名与异常类型名，不回显供应商原始异常消息：真实供应商的异常串里常带端点 URL、
     * 请求 ID，个别 SDK 甚至会把密钥拼进 message，落盘即泄密。
     */
    private PhotoScanResult callVisionProvider(PhotoScanRequest req) {
        try {
            return visionScanPort.scanCompartmentPhoto(req);
        } catch (BizException ex) {
            throw ex;
        } catch (RuntimeException ex) {
            log.warn("AI vision scan failed on SPI seam: adapter={} cause={} -> 503 AI_SERVICE_UNAVAILABLE",
                    visionScanPort.getClass().getSimpleName(), ex.getClass().getName());
            throw new BizException(
                    ErrorCode.AI_SERVICE_UNAVAILABLE,
                    ErrorCode.AI_SERVICE_UNAVAILABLE.defaultMessage());
        }
    }
}
