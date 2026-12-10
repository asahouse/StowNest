package com.stownest.api;

import com.stownest.api.exception.GlobalExceptionHandler;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.common.api.ApiResponse;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.context.request.async.AsyncRequestTimeoutException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

class SseDisconnectHandlingTest {

    @AfterEach
    void cleanupRequestContext() {
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void brokerSilentlyDetachesUnusableEmittersWithoutCallingCompleteOrCompleteWithError() {
        AtomicBoolean completeCalled = new AtomicBoolean(false);
        AtomicBoolean completeWithErrorCalled = new AtomicBoolean(false);
        AtomicBoolean throwOnSend = new AtomicBoolean(false);

        HouseholdEventBroker broker = new HouseholdEventBroker() {
            @Override
            protected SseEmitter createEmitter() {
                return new SseEmitter(EMITTER_TIMEOUT_MS) {
                    @Override
                    public void send(SseEventBuilder builder) throws IOException {
                        if (throwOnSend.get()) {
                            throw new AsyncRequestNotUsableException("Response not usable after client disconnect");
                        }
                    }

                    @Override
                    public synchronized void complete() {
                        completeCalled.set(true);
                    }

                    @Override
                    public synchronized void completeWithError(Throwable ex) {
                        completeWithErrorCalled.set(true);
                    }
                };
            }
        };

        // 1. 订阅初始写入即断连：静默摘除，不调 complete / completeWithError
        throwOnSend.set(true);
        broker.subscribe(1001L, 1L);
        assertThat(broker.activeConnectionCount()).isZero();
        assertThat(broker.activeUserConnectionCount(1001L, 1L)).isZero();
        assertThat(completeCalled.get()).isFalse();
        assertThat(completeWithErrorCalled.get()).isFalse();

        // 2. 广播阶段断连：静默摘除，不调 complete
        throwOnSend.set(false);
        broker.subscribe(1001L, 2L);
        assertThat(broker.activeConnectionCount()).isEqualTo(1);
        throwOnSend.set(true);
        broker.broadcast(1001L, "item-changed", Map.of("snapshotVersion", 13));
        assertThat(broker.activeConnectionCount()).isZero();
        assertThat(broker.activeUserConnectionCount(1001L, 2L)).isZero();
        assertThat(completeCalled.get()).isFalse();
        assertThat(completeWithErrorCalled.get()).isFalse();

        // 3. 心跳阶段断连：静默摘除，不调 complete
        throwOnSend.set(false);
        broker.subscribe(1001L, 3L);
        assertThat(broker.activeConnectionCount()).isEqualTo(1);
        throwOnSend.set(true);
        broker.sendHeartbeats();
        assertThat(broker.activeConnectionCount()).isZero();
        assertThat(broker.activeUserConnectionCount(1001L, 3L)).isZero();
        assertThat(completeCalled.get()).isFalse();
        assertThat(completeWithErrorCalled.get()).isFalse();
    }

    @Test
    void brokerStillEvictsOldestActiveConnectionWhenExceedingMaxThree() {
        AtomicInteger completeCount = new AtomicInteger(0);
        HouseholdEventBroker broker = new HouseholdEventBroker() {
            @Override
            protected SseEmitter createEmitter() {
                return new SseEmitter(EMITTER_TIMEOUT_MS) {
                    @Override
                    public void send(SseEventBuilder builder) {
                        // no-op
                    }

                    @Override
                    public synchronized void complete() {
                        completeCount.incrementAndGet();
                    }
                };
            }
        };

        for (int i = 0; i < 4; i++) {
            broker.subscribe(1001L, 7L);
        }
        assertThat(broker.activeUserConnectionCount(1001L, 7L)).isEqualTo(3);
        assertThat(completeCount.get()).isEqualTo(1);
    }

    @Test
    void globalExceptionHandlerReturnsEmptyBodyForAsyncDisconnectAndEventStreamContext() {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        GlobalExceptionHandler handler = new GlobalExceptionHandler(metrics);

        // 1. 直接触发 AsyncRequestNotUsableException / AsyncRequestTimeoutException -> 无 JSON 体
        ResponseEntity<Void> notUsableResp = handler.handleAsyncDisconnect(
                new AsyncRequestNotUsableException("Broken pipe"));
        assertThat(notUsableResp).isNotNull();
        assertThat(notUsableResp.getStatusCode().value()).isEqualTo(204);
        assertThat(notUsableResp.getBody()).isNull();

        ResponseEntity<Void> timeoutResp = handler.handleAsyncDisconnect(new AsyncRequestTimeoutException());
        assertThat(timeoutResp).isNotNull();
        assertThat(timeoutResp.getStatusCode().value()).isEqualTo(204);

        // 2. 已提交响应时返回 null，避免二次写出触发 HttpMessageNotWritableException
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/v1/households/1001/events");
        MockHttpServletResponse committedResp = new MockHttpServletResponse();
        committedResp.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        committedResp.setCommitted(true);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req, committedResp));

        assertThat(handler.handleAsyncDisconnect(new AsyncRequestNotUsableException("closed"))).isNull();
        assertThat(handler.handleUnexpected(new HttpMessageNotWritableException("No converter for ApiResponse with text/event-stream"))).isNull();

        // 3. 未提交但为 text/event-stream 请求上下文时返回空 204（绝不写 JSON）
        MockHttpServletResponse uncommittedSseResp = new MockHttpServletResponse();
        uncommittedSseResp.setContentType(MediaType.TEXT_EVENT_STREAM_VALUE);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req, uncommittedSseResp));

        ResponseEntity<ApiResponse<Void>> sseResp = handler.handleUnexpected(new RuntimeException("stream aborted"));
        assertThat(sseResp).isNotNull();
        assertThat(sseResp.getStatusCode().value()).isEqualTo(204);
        assertThat(sseResp.getBody()).isNull();
    }
}
