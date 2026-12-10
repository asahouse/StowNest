package com.stownest.common.exception;

/**
 * 限流与配额超限异常（携带 Retry-After 及剩余配额响应头元数据）。
 */
public class RateLimitException extends BizException {

    private final long retryAfterSeconds;
    private final Integer remaining;
    private final Integer dailyRemaining;

    public RateLimitException(ErrorCode errorCode, String message, long retryAfterSeconds) {
        this(errorCode, message, retryAfterSeconds, null, null);
    }

    public RateLimitException(
            ErrorCode errorCode,
            String message,
            long retryAfterSeconds,
            Integer remaining,
            Integer dailyRemaining
    ) {
        super(errorCode, message);
        this.retryAfterSeconds = Math.max(1L, retryAfterSeconds);
        this.remaining = remaining;
        this.dailyRemaining = dailyRemaining;
    }

    public long getRetryAfterSeconds() {
        return retryAfterSeconds;
    }

    public Integer getRemaining() {
        return remaining;
    }

    public Integer getDailyRemaining() {
        return dailyRemaining;
    }
}
