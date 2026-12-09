package com.stownest.api.controller;

import com.stownest.api.observability.StowNestMetrics;
import com.stownest.common.api.ApiResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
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

    public TelemetryController(StowNestMetrics metrics) {
        this.metrics = metrics;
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
    @org.apache.skywalking.apm.toolkit.trace.Tag(key = "errorKind", value = "arg[0].errorKind")
    @PostMapping("/frontend")
    public ApiResponse<Void> ingestFrontend(@RequestBody FrontendTelemetryPayload payload) {
        if (payload.frameMs() != null && payload.drawCalls() != null && payload.geometries() != null) {
            metrics.updateFrontendRenderMetrics(payload.frameMs(), payload.drawCalls(), payload.geometries());
        }
        if (payload.errorKind() != null && !payload.errorKind().isBlank()) {
            metrics.recordFrontendError(payload.errorKind());
        }
        return ApiResponse.ok();
    }
}
