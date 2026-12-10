package com.stownest.api.observability;

import com.stownest.api.sse.HouseholdEventBroker;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.DistributionSummary;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

/**
 * StowNest 全栈自定义 Prometheus 业务与基础设施指标注册中心：
 * - 业务/AI：AI 识图次数与耗时、物品变更量、多家庭越权拦截、SSE 在线连接数、S3 预签名数；
 * - 基础设施探针：定期探测 RustFS/MinIO S3 /health 暴露 stownest_s3_up 与 latency；
 * - 前端 3D RUM：Three.js 单帧耗时、Draw Calls、几何体数量、前端异常数。
 */
@Component
public class StowNestMetrics {

    private final MeterRegistry meterRegistry;
    private final String s3HealthUrl;
    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(2))
            .build();

    private final AtomicInteger s3Up = new AtomicInteger(0);
    private final AtomicReference<Double> s3LatencyMs = new AtomicReference<>(0.0);
    private final AtomicReference<Double> frontendFrameMs = new AtomicReference<>(0.0);
    private final AtomicReference<Double> frontendDrawCalls = new AtomicReference<>(0.0);
    private final AtomicReference<Double> frontendGeometries = new AtomicReference<>(0.0);
    private final AtomicReference<Double> frontendTextures = new AtomicReference<>(0.0);
    private final DistributionSummary frameMsDistribution;
    private final DistributionSummary drawCallsDistribution;

    public StowNestMetrics(
            MeterRegistry meterRegistry,
            HouseholdEventBroker eventBroker,
            @Value("${stownest.s3.endpoint:http://localhost:9000}") String s3Endpoint
    ) {
        this.meterRegistry = meterRegistry;
        this.s3HealthUrl = s3Endpoint.replaceAll("/+$", "") + "/health";

        Gauge.builder("stownest_sse_connections", eventBroker, HouseholdEventBroker::activeConnectionCount)
                .description("Active SSE household event connections")
                .register(meterRegistry);

        Gauge.builder("stownest_s3_up", s3Up, AtomicInteger::get)
                .description("RustFS/MinIO S3 availability (1=UP, 0=DOWN)")
                .register(meterRegistry);

        Gauge.builder("stownest_s3_latency_ms", s3LatencyMs, AtomicReference::get)
                .description("RustFS/MinIO S3 health probe latency in milliseconds")
                .register(meterRegistry);

        Gauge.builder("stownest_frontend_frame_ms", frontendFrameMs, AtomicReference::get)
                .description("Latest Three.js frame render duration in ms")
                .register(meterRegistry);

        Gauge.builder("stownest_frontend_draw_calls", frontendDrawCalls, AtomicReference::get)
                .description("Latest Three.js WebGL draw calls per render")
                .register(meterRegistry);

        Gauge.builder("stownest_frontend_geometries", frontendGeometries, AtomicReference::get)
                .description("Latest Three.js cached WebGL geometries")
                .register(meterRegistry);

        Gauge.builder("stownest_frontend_textures", frontendTextures, AtomicReference::get)
                .description("Latest Three.js cached WebGL textures")
                .register(meterRegistry);

        this.frameMsDistribution = DistributionSummary.builder("stownest_frontend_frame_ms_dist")
                .description("Three.js frame render duration distribution in ms")
                .publishPercentileHistogram()
                .register(meterRegistry);

        this.drawCallsDistribution = DistributionSummary.builder("stownest_frontend_draw_calls_dist")
                .description("Three.js WebGL draw calls distribution")
                .publishPercentileHistogram()
                .register(meterRegistry);

        probeS3Health();
    }

    public void recordAiScan(String provider, long durationMs) {
        String tagProvider = (provider == null || provider.isBlank()) ? "unknown" : provider;
        Counter.builder("stownest_ai_scan_total")
                .tag("provider", tagProvider)
                .description("Total AI compartment photo scan requests")
                .register(meterRegistry)
                .increment();
        Timer.builder("stownest_ai_scan_duration")
                .tag("provider", tagProvider)
                .description("AI compartment photo scan duration")
                .register(meterRegistry)
                .record(durationMs, TimeUnit.MILLISECONDS);
    }

    public void recordRbacDenied() {
        Counter.builder("stownest_rbac_denied_total")
                .description("Total cross-household RBAC 403 rejections")
                .register(meterRegistry)
                .increment();
    }

    public void recordItemMutation(String action) {
        Counter.builder("stownest_item_mutations_total")
                .tag("action", action)
                .description("Total item mutations (add, take, return)")
                .register(meterRegistry)
                .increment();
    }

    public void recordMediaPresign() {
        Counter.builder("stownest_media_presign_total")
                .description("Total S3 presigned upload URL requests")
                .register(meterRegistry)
                .increment();
    }

    public void updateFrontendRenderMetrics(double frameMs, double drawCalls, double geometries) {
        updateFrontendRenderMetrics(Double.valueOf(frameMs), Double.valueOf(drawCalls), Double.valueOf(geometries), null);
    }

    public void updateFrontendRenderMetrics(Double frameMs, Double drawCalls, Double geometries, Double textures) {
        if (isValidMetric(frameMs)) {
            frontendFrameMs.set(frameMs);
            frameMsDistribution.record(frameMs);
        }
        if (isValidMetric(drawCalls)) {
            frontendDrawCalls.set(drawCalls);
            drawCallsDistribution.record(drawCalls);
        }
        if (isValidMetric(geometries)) {
            frontendGeometries.set(geometries);
        }
        if (isValidMetric(textures)) {
            frontendTextures.set(textures);
        }
    }

    public void recordFrontendError(String kind) {
        String safeKind = FrontendErrorKind.normalize(kind).name();
        Counter.builder("stownest_frontend_errors_total")
                .tag("kind", safeKind)
                .description("Total frontend JS / WebGL / API telemetry errors")
                .register(meterRegistry)
                .increment();
    }

    public void recordAiRateLimited(String reason) {
        String safeReason = switch (reason == null ? "" : reason) {
            case "minute", "user_minute", "daily" -> reason;
            default -> "other";
        };
        Counter.builder("stownest_ai_rate_limited_total")
                .tag("reason", safeReason)
                .description("Total AI photo scan rejections due to rate limit or daily quota")
                .register(meterRegistry)
                .increment();
    }

    private static boolean isValidMetric(Double value) {
        return value != null && Double.isFinite(value) && value >= 0.0;
    }

    @Scheduled(fixedDelay = 15000)
    public void probeS3Health() {
        long start = System.nanoTime();
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(s3HealthUrl))
                    .timeout(Duration.ofSeconds(2))
                    .GET()
                    .build();
            HttpResponse<Void> resp = httpClient.send(req, HttpResponse.BodyHandlers.discarding());
            double elapsedMs = (System.nanoTime() - start) / 1_000_000.0;
            s3LatencyMs.set(Math.round(elapsedMs * 100.0) / 100.0);
            s3Up.set(resp.statusCode() >= 200 && resp.statusCode() < 400 ? 1 : 0);
        } catch (Exception ex) {
            s3Up.set(0);
        }
    }
}
