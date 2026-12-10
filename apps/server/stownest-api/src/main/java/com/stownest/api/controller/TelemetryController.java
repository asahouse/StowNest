package com.stownest.api.controller;

import com.stownest.api.observability.StowNestMetrics;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.common.api.ApiResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "Telemetry", description = "前端 Vue 3 与 Three.js 3D 渲染性能指标采集接口")
@RestController
@RequestMapping("/api/v1/telemetry")
public class TelemetryController {

    private final StowNestMetrics metrics;
    private final RedisRateLimitService rateLimitService;

    public TelemetryController(StowNestMetrics metrics, RedisRateLimitService rateLimitService) {
        this.metrics = metrics;
        this.rateLimitService = rateLimitService;
    }

    public record FrontendTelemetryPayload(
            Double frameMs,
            Double drawCalls,
            Double geometries,
            Double textures,
            String errorKind,
            String errorMessage
    ) {
    }

    @Operation(summary = "上报前端 3D 渲染性能或客户端异常")
    @Trace(operationName = "FrontendTelemetryIngest")
    @PostMapping("/frontend")
    public ApiResponse<Void> ingestFrontend(
            @RequestBody(required = false) FrontendTelemetryPayload payload,
            HttpServletRequest request) {
        rateLimitService.checkTelemetryAllowed(resolveClientIp(request));
        if (payload == null) {
            return ApiResponse.ok();
        }
        metrics.updateFrontendRenderMetrics(
                payload.frameMs(),
                payload.drawCalls(),
                payload.geometries(),
                payload.textures()
        );
        if (payload.errorKind() != null && !payload.errorKind().isBlank()) {
            metrics.recordFrontendError(payload.errorKind());
        }
        return ApiResponse.ok();
    }

    private static String resolveClientIp(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        String xff = request.getHeader("X-Forwarded-For");
        if (xff != null && !xff.isBlank()) {
            int comma = xff.indexOf(',');
            return (comma > 0 ? xff.substring(0, comma) : xff).trim();
        }
        return request.getRemoteAddr();
    }
}
