package com.stownest.api;

import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.config.S3StorageProperties;
import com.stownest.api.controller.AiScanController;
import com.stownest.api.controller.MediaController;
import com.stownest.api.controller.TelemetryController;
import com.stownest.api.exception.GlobalExceptionHandler;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.service.RedisRateLimitService;
import com.stownest.auth.service.RedisRateLimitService.AiQuotaDecision;
import com.stownest.auth.service.RedisRateLimitService.AiQuotaStatus;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.service.SpaceDomainService;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.PresignedPutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.io.IOException;
import java.net.URI;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class PrA1HardeningUnitTest {

    @AfterEach
    void cleanup() {
        HouseholdContext.clear();
    }

    @Test
    void aiScanRejectsCrossHouseholdCompartmentIdorAndEnforcesRateLimits() {
        VisionScanPort visionScanPort = mock(VisionScanPort.class);
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        SpaceDomainService spaceDomainService = mock(SpaceDomainService.class);
        RedisRateLimitService rateLimitService = mock(RedisRateLimitService.class);

        AiScanController controller = new AiScanController(
                visionScanPort, metrics, spaceDomainService, rateLimitService
        );

        HouseholdContext.set(1L, 1001L, HouseholdRole.MEMBER);

        // 1. 跨屋企 compartmentId IDOR 必须被提前拦截
        doThrow(new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "目标储物格不存在或不属于当前屋企"))
                .when(spaceDomainService).requireHouseholdCompartment(1001L, 20001L);

        assertThatThrownBy(() -> controller.photoScan(
                1001L, new AiScanController.ScanBody(20001L, null, null)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        verify(visionScanPort, never()).scanCompartmentPhoto(any());

        // 2. 合法归属储物格 + 未超限时返回配额头
        when(spaceDomainService.requireHouseholdCompartment(1001L, 10003L))
                .thenReturn(new CompartmentEntity());
        when(rateLimitService.consumeAiPhotoScan(1001L, 1L))
                .thenReturn(new AiQuotaDecision(true, null, 9, 99, 0));
        when(visionScanPort.scanCompartmentPhoto(any()))
                .thenReturn(new PhotoScanResult("mock-agentscope", List.of()));

        ResponseEntity<ApiResponse<PhotoScanResult>> okResp = controller.photoScan(
                1001L, new AiScanController.ScanBody(10003L, "http://img", "药箱"));
        assertThat(okResp.getStatusCode().value()).isEqualTo(200);
        assertThat(okResp.getHeaders().getFirst("X-RateLimit-Remaining")).isEqualTo("9");
        assertThat(okResp.getHeaders().getFirst("X-RateLimit-Daily-Remaining")).isEqualTo("99");

        // 3. 分钟冷却 vs 日额度耗尽区分返回不同 ErrorCode
        when(rateLimitService.consumeAiPhotoScan(1001L, 1L))
                .thenReturn(new AiQuotaDecision(false, "minute", 0, 88, 30))
                .thenReturn(new AiQuotaDecision(false, "daily", 0, 0, 3600));

        assertThatThrownBy(() -> controller.photoScan(
                1001L, new AiScanController.ScanBody(10003L, null, null)))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> {
                    RateLimitException rle = (RateLimitException) ex;
                    assertThat(rle.getErrorCode()).isEqualTo(ErrorCode.AI_RATE_LIMIT_MINUTE);
                    assertThat(rle.getRetryAfterSeconds()).isEqualTo(30L);
                });

        assertThatThrownBy(() -> controller.photoScan(
                1001L, new AiScanController.ScanBody(10003L, null, null)))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> assertThat(((RateLimitException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.AI_QUOTA_DAILY_EXHAUSTED));

        assertThat(registry.get("stownest_ai_rate_limited_total").tag("reason", "minute").counter().count())
                .isEqualTo(1.0);
        assertThat(registry.get("stownest_ai_rate_limited_total").tag("reason", "daily").counter().count())
                .isEqualTo(1.0);

        // 4. quota 查询接口
        when(rateLimitService.getAiDailyQuota(1001L))
                .thenReturn(new AiQuotaStatus(1001L, "20261209", 100, 12, 88, 10));
        assertThat(controller.quota(1001L).data().dailyRemaining()).isEqualTo(88);
    }

    @Test
    void telemetryNormalizesHighCardinalityErrorKindAndRecordsTexturesAndHistograms() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        RedisRateLimitService rateLimitService = mock(RedisRateLimitService.class);
        TelemetryController controller = new TelemetryController(metrics, rateLimitService);
        HttpServletRequest req = mock(HttpServletRequest.class);
        when(req.getRemoteAddr()).thenReturn("127.0.0.1");

        controller.ingestFrontend(
                new TelemetryController.FrontendTelemetryPayload(16.4, 28.0, 120.0, 42.0, "webgl", "ctx lost"),
                req
        );
        controller.ingestFrontend(
                new TelemetryController.FrontendTelemetryPayload(null, null, null, null, "evil-unbounded-tag-12345", "x"),
                req
        );

        assertThat(registry.get("stownest_frontend_textures").gauge().value()).isEqualTo(42.0);
        assertThat(registry.get("stownest_frontend_frame_ms_dist").summary().count()).isEqualTo(1L);
        assertThat(registry.get("stownest_frontend_draw_calls_dist").summary().count()).isEqualTo(1L);
        assertThat(registry.get("stownest_frontend_errors_total").tag("kind", "WEBGL_CONTEXT_LOST").counter().count())
                .isEqualTo(1.0);
        assertThat(registry.get("stownest_frontend_errors_total").tag("kind", "OTHER").counter().count())
                .isEqualTo(1.0);
        assertThat(registry.find("stownest_frontend_errors_total").tag("kind", "evil-unbounded-tag-12345").counter())
                .isNull();
    }

    @Test
    void globalExceptionHandlerSanitizes500AndReturns400And429Headers() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        GlobalExceptionHandler handler = new GlobalExceptionHandler(metrics);

        var resp500 = handler.handleUnexpected(new RuntimeException("jdbc:postgresql://secret_pwd@internal-host/db"));
        assertThat(resp500.getStatusCode().value()).isEqualTo(500);
        assertThat(resp500.getBody()).isNotNull();
        assertThat(resp500.getBody().message()).contains("系统繁忙").contains("追踪号");
        assertThat(resp500.getBody().message()).doesNotContain("secret_pwd").doesNotContain("jdbc");

        var respMissing = handler.handleMissingParam(new MissingServletRequestParameterException("q", "String"));
        assertThat(respMissing.getStatusCode().value()).isEqualTo(400);

        MethodArgumentTypeMismatchException mismatch = mock(MethodArgumentTypeMismatchException.class);
        when(mismatch.getName()).thenReturn("householdId");
        assertThat(handler.handleTypeMismatch(mismatch).getStatusCode().value()).isEqualTo(400);

        assertThat(handler.handleNotReadable(mock(HttpMessageNotReadableException.class)).getStatusCode().value())
                .isEqualTo(400);

        var resp429 = handler.handleBiz(new RateLimitException(ErrorCode.AI_RATE_LIMIT_MINUTE, "too fast", 45, 0, 80));
        assertThat(resp429.getStatusCode().value()).isEqualTo(429);
        assertThat(resp429.getHeaders().getFirst("Retry-After")).isEqualTo("45");
        assertThat(resp429.getHeaders().getFirst("X-RateLimit-Remaining")).isEqualTo("0");
        assertThat(resp429.getHeaders().getFirst("X-RateLimit-Daily-Remaining")).isEqualTo("80");
    }

    @Test
    void mediaPresignEnforcesWhitelistAndSizeAndTmpPrefix() throws Exception {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        S3Presigner presigner = mock(S3Presigner.class);
        S3StorageProperties props = new S3StorageProperties();
        props.setEndpoint("http://s3:9000");
        props.setPublicEndpoint("https://cdn.stownest.local");
        props.setBucket("stownest-media");

        PresignedPutObjectRequest presigned = mock(PresignedPutObjectRequest.class);
        when(presigned.url()).thenReturn(URI.create("https://cdn.stownest.local/stownest-media/tmp/signed").toURL());
        when(presigner.presignPutObject(any(PutObjectPresignRequest.class))).thenReturn(presigned);

        MediaController controller = new MediaController(metrics, presigner, props);

        assertThatThrownBy(() -> controller.presign(
                1001L, new MediaController.PresignRequest("doc.pdf", "application/pdf", 1024L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> controller.presign(
                1001L, new MediaController.PresignRequest("big.jpg", "image/jpeg", 10_485_761L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        ApiResponse<MediaController.PresignResponse> ok = controller.presign(
                1001L, new MediaController.PresignRequest("../drawer photo.png", "image/png", 2048L));
        assertThat(ok.data().objectKey()).startsWith("tmp/households/1001/");
        assertThat(ok.data().publicUrl()).startsWith("https://cdn.stownest.local/stownest-media/tmp/households/1001/");
    }

    @Test
    void sseBrokerEnforcesMaxThreeConnectionsPerUserAndCleansDeadEmitters() throws Exception {
        HouseholdEventBroker broker = new HouseholdEventBroker();
        for (int i = 0; i < 4; i++) {
            broker.subscribe(1001L, 7L);
        }
        assertThat(broker.activeUserConnectionCount(1001L, 7L)).isEqualTo(3);
        assertThat(broker.activeConnectionCount()).isEqualTo(3);

        // 独立用户可拥有自己的连接
        broker.subscribe(1001L, 8L);
        assertThat(broker.activeConnectionCount()).isEqualTo(4);

        // 测试死连接在心跳时自动被移除
        java.util.concurrent.atomic.AtomicInteger sendCount = new java.util.concurrent.atomic.AtomicInteger();
        HouseholdEventBroker deadTestBroker = new HouseholdEventBroker() {
            @Override
            protected SseEmitter createEmitter() {
                return new SseEmitter(EMITTER_TIMEOUT_MS) {
                    @Override
                    public void send(SseEventBuilder builder) throws IOException {
                        if (sendCount.incrementAndGet() > 1) {
                            throw new IOException("broken pipe");
                        }
                    }
                };
            }
        };
        deadTestBroker.subscribe(1001L, 9L);
        assertThat(deadTestBroker.activeConnectionCount()).isEqualTo(1);
        deadTestBroker.sendHeartbeats();
        assertThat(deadTestBroker.activeConnectionCount()).isZero();
        assertThat(deadTestBroker.activeUserConnectionCount(1001L, 9L)).isZero();
    }
}
