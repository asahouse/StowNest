package com.stownest.auth.service;

import com.stownest.auth.config.RateLimitProperties;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.RedisScript;

import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class RedisRateLimitServiceTest {

    private StringRedisTemplate redisTemplate;
    private ValueOperations<String, String> valueOps;
    private RateLimitProperties props;
    private RedisRateLimitService service;

    @SuppressWarnings("unchecked")
    @BeforeEach
    void setUp() {
        redisTemplate = mock(StringRedisTemplate.class);
        valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);
        props = new RateLimitProperties();
        service = new RedisRateLimitService(redisTemplate, props);
    }

    @Test
    void loginBlocksAfterFiveFailuresAndClearsOnSuccess() {
        when(valueOps.get("stownest:rl:login:fail:demo")).thenReturn("5");
        when(redisTemplate.getExpire("stownest:rl:login:fail:demo", TimeUnit.SECONDS)).thenReturn(600L);

        assertThatThrownBy(() -> service.checkLoginAllowed("127.0.0.1", "Demo"))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> {
                    RateLimitException rle = (RateLimitException) ex;
                    assertThat(rle.getErrorCode()).isEqualTo(ErrorCode.TOO_MANY_REQUESTS);
                    assertThat(rle.getRetryAfterSeconds()).isEqualTo(600L);
                });

        service.clearLoginFailure("Demo");
        verify(redisTemplate).delete("stownest:rl:login:fail:demo");
    }

    @SuppressWarnings("unchecked")
    @Test
    void loginIpRateLimitBlocksOverTwentyAttempts() {
        when(valueOps.get(anyString())).thenReturn("0");
        when(redisTemplate.execute(any(RedisScript.class), anyList(), any()))
                .thenReturn(List.of(21L, 280L));

        assertThatThrownBy(() -> service.checkLoginAllowed("10.0.0.5", "demo"))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> {
                    RateLimitException rle = (RateLimitException) ex;
                    assertThat(rle.getErrorCode()).isEqualTo(ErrorCode.TOO_MANY_REQUESTS);
                    assertThat(rle.getRetryAfterSeconds()).isEqualTo(280L);
                });
    }

    @SuppressWarnings("unchecked")
    @Test
    void consumeAiPhotoScanDistinguishesAllowedMinuteUserMinuteAndDaily() {
        when(redisTemplate.execute(any(RedisScript.class), anyList(), any(), any(), any(), any(), any()))
                .thenReturn(List.of(0L, 9L, 99L, 0L))
                .thenReturn(List.of(1L, 0L, 90L, 42L))
                .thenReturn(List.of(3L, 0L, 90L, 35L))
                .thenReturn(List.of(2L, 0L, 0L, 3600L));

        var ok = service.consumeAiPhotoScan(1001L, 1L);
        assertThat(ok.allowed()).isTrue();
        assertThat(ok.minuteRemaining()).isEqualTo(9);
        assertThat(ok.dailyRemaining()).isEqualTo(99);

        var hhMinute = service.consumeAiPhotoScan(1001L, 1L);
        assertThat(hhMinute.allowed()).isFalse();
        assertThat(hhMinute.rejectReason()).isEqualTo("minute");
        assertThat(hhMinute.retryAfterSeconds()).isEqualTo(42L);
        assertThat(hhMinute.dailyRemaining()).isEqualTo(90);

        var userMinute = service.consumeAiPhotoScan(1001L, 1L);
        assertThat(userMinute.allowed()).isFalse();
        assertThat(userMinute.rejectReason()).isEqualTo("user_minute");
        assertThat(userMinute.retryAfterSeconds()).isEqualTo(35L);

        var daily = service.consumeAiPhotoScan(1001L, 1L);
        assertThat(daily.allowed()).isFalse();
        assertThat(daily.rejectReason()).isEqualTo("daily");
        assertThat(daily.retryAfterSeconds()).isEqualTo(3600L);
        assertThat(daily.dailyRemaining()).isZero();
    }

    @SuppressWarnings("unchecked")
    @Test
    void telemetryRateLimitBlocksOverThirtyPerMinute() {
        when(redisTemplate.execute(any(RedisScript.class), anyList(), any()))
                .thenReturn(List.of(31L, 50L));

        assertThatThrownBy(() -> service.checkTelemetryAllowed("192.168.1.9"))
                .isInstanceOf(RateLimitException.class)
                .satisfies(ex -> assertThat(((RateLimitException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.TOO_MANY_REQUESTS));
    }
}
