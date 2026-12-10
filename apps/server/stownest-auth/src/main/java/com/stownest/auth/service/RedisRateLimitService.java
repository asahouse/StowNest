package com.stownest.auth.service;

import com.stownest.auth.config.RateLimitProperties;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

/**
 * 基于 Redis + 原子 Lua 脚本的分布式限流与配额控制服务。
 */
@Service
public class RedisRateLimitService {

    private static final Logger log = LoggerFactory.getLogger(RedisRateLimitService.class);
    private static final DateTimeFormatter DAY_FMT = DateTimeFormatter.BASIC_ISO_DATE;

    private static final DefaultRedisScript<List> INCR_WITH_TTL_SCRIPT = createScript("""
            local current = redis.call('INCR', KEYS[1])
            local ttl = redis.call('TTL', KEYS[1])
            if current == 1 or ttl < 0 then
                redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
                ttl = tonumber(ARGV[1])
            end
            return {current, ttl}
            """);

    private static final DefaultRedisScript<List> AI_QUOTA_CONSUME_SCRIPT = createScript("""
            local dayCurr = tonumber(redis.call('GET', KEYS[1]) or '0')
            local hhMinCurr = tonumber(redis.call('GET', KEYS[2]) or '0')
            local userMinCurr = tonumber(redis.call('GET', KEYS[3]) or '0')
            local dayLimit = tonumber(ARGV[1])
            local dayTtl = tonumber(ARGV[2])
            local hhMinLimit = tonumber(ARGV[3])
            local minTtl = tonumber(ARGV[4])
            local userMinLimit = tonumber(ARGV[5])
            if dayCurr >= dayLimit then
                local remTtl = redis.call('TTL', KEYS[1])
                if remTtl < 1 then remTtl = dayTtl end
                return {2, 0, 0, remTtl}
            end
            if hhMinCurr >= hhMinLimit then
                local remTtl = redis.call('TTL', KEYS[2])
                if remTtl < 1 then remTtl = minTtl end
                return {1, 0, dayLimit - dayCurr, remTtl}
            end
            if userMinCurr >= userMinLimit then
                local remTtl = redis.call('TTL', KEYS[3])
                if remTtl < 1 then remTtl = minTtl end
                return {3, 0, dayLimit - dayCurr, remTtl}
            end
            local newDay = redis.call('INCR', KEYS[1])
            if newDay == 1 or redis.call('TTL', KEYS[1]) < 0 then
                redis.call('EXPIRE', KEYS[1], dayTtl)
            end
            local newHhMin = redis.call('INCR', KEYS[2])
            if newHhMin == 1 or redis.call('TTL', KEYS[2]) < 0 then
                redis.call('EXPIRE', KEYS[2], minTtl)
            end
            local newUserMin = redis.call('INCR', KEYS[3])
            if newUserMin == 1 or redis.call('TTL', KEYS[3]) < 0 then
                redis.call('EXPIRE', KEYS[3], minTtl)
            end
            local hhRem = hhMinLimit - newHhMin
            local userRem = userMinLimit - newUserMin
            local minRem = hhRem < userRem and hhRem or userRem
            if minRem < 0 then minRem = 0 end
            local dayRem = dayLimit - newDay
            if dayRem < 0 then dayRem = 0 end
            return {0, minRem, dayRem, 0}
            """);

    private final StringRedisTemplate redisTemplate;
    private final RateLimitProperties properties;

    public RedisRateLimitService(
            @Autowired(required = false) StringRedisTemplate redisTemplate,
            RateLimitProperties properties
    ) {
        this.redisTemplate = redisTemplate;
        this.properties = properties;
    }

    public record AiQuotaDecision(
            boolean allowed,
            String rejectReason,
            int minuteRemaining,
            int dailyRemaining,
            long retryAfterSeconds
    ) {
    }

    public record AiQuotaStatus(
            Long householdId,
            String date,
            int dailyLimit,
            int dailyUsed,
            int dailyRemaining,
            int minuteLimit
    ) {
    }

    public void checkLoginAllowed(String clientIp, String accountKey) {
        if (!isActive()) {
            return;
        }
        String normalizedAccount = normalizeAccount(accountKey);
        if (normalizedAccount != null) {
            String failKey = loginFailKey(normalizedAccount);
            try {
                String raw = redisTemplate.opsForValue().get(failKey);
                long fails = raw == null ? 0L : Long.parseLong(raw);
                if (fails >= properties.getLoginAccountMaxFailures()) {
                    Long ttl = redisTemplate.getExpire(failKey, TimeUnit.SECONDS);
                    long waitSec = (ttl != null && ttl > 0) ? ttl : properties.getLoginAccountLockSeconds();
                    throw new RateLimitException(
                            ErrorCode.TOO_MANY_REQUESTS,
                            "连续登录失败次数过多，账号已被临时锁定，请稍后再试",
                            waitSec
                    );
                }
            } catch (RateLimitException ex) {
                throw ex;
            } catch (DataAccessException | NumberFormatException ex) {
                log.warn("Redis unavailable during login failure check: {}", ex.getMessage());
            }
        }

        if (clientIp != null && !clientIp.isBlank()) {
            CounterHit hit = incrementWindow(
                    "stownest:rl:login:ip:" + clientIp.trim(),
                    properties.getLoginIpWindowSeconds()
            );
            if (hit != null && hit.count() > properties.getLoginIpLimit()) {
                throw new RateLimitException(
                        ErrorCode.TOO_MANY_REQUESTS,
                        "登录尝试过于频繁，请稍后再试",
                        hit.ttlSeconds()
                );
            }
        }
    }

    public void recordLoginFailure(String accountKey) {
        if (!isActive()) {
            return;
        }
        String normalizedAccount = normalizeAccount(accountKey);
        if (normalizedAccount == null) {
            return;
        }
        incrementWindow(loginFailKey(normalizedAccount), properties.getLoginAccountLockSeconds());
    }

    public void clearLoginFailure(String accountKey) {
        if (!isActive()) {
            return;
        }
        String normalizedAccount = normalizeAccount(accountKey);
        if (normalizedAccount == null) {
            return;
        }
        try {
            redisTemplate.delete(loginFailKey(normalizedAccount));
        } catch (DataAccessException ex) {
            log.warn("Redis unavailable clearing login failure key: {}", ex.getMessage());
        }
    }

    public AiQuotaDecision consumeAiPhotoScan(Long householdId, Long userId) {
        if (!isActive()) {
            return new AiQuotaDecision(
                    true, null, properties.getAiHouseholdPerMinute(), properties.getAiHouseholdPerDay(), 0
            );
        }
        ZonedDateTime now = ZonedDateTime.now(resolveZoneId());
        String dayKey = aiDailyKey(householdId, now);
        String hhMinKey = "stownest:rl:ai:hh:min:" + householdId;
        String userMinKey = "stownest:rl:ai:user:min:" + householdId + ":" + userId;
        long secondsToMidnight = secondsUntilMidnight(now);

        try {
            @SuppressWarnings("unchecked")
            List<Object> res = redisTemplate.execute(
                    AI_QUOTA_CONSUME_SCRIPT,
                    List.of(dayKey, hhMinKey, userMinKey),
                    String.valueOf(properties.getAiHouseholdPerDay()),
                    String.valueOf(secondsToMidnight),
                    String.valueOf(properties.getAiHouseholdPerMinute()),
                    "60",
                    String.valueOf(properties.getAiUserPerMinute())
            );
            if (res == null || res.size() < 4) {
                return new AiQuotaDecision(
                        true, null, properties.getAiHouseholdPerMinute(), properties.getAiHouseholdPerDay(), 0
                );
            }
            int status = toInt(res.get(0));
            int minuteRemaining = toInt(res.get(1));
            int dailyRemaining = toInt(res.get(2));
            long retryAfter = toLong(res.get(3));

            return switch (status) {
                case 0 -> new AiQuotaDecision(true, null, minuteRemaining, dailyRemaining, 0);
                case 2 -> new AiQuotaDecision(false, "daily", 0, 0, Math.max(1L, retryAfter));
                case 3 -> new AiQuotaDecision(false, "user_minute", 0, dailyRemaining, Math.max(1L, retryAfter));
                default -> new AiQuotaDecision(false, "minute", 0, dailyRemaining, Math.max(1L, retryAfter));
            };
        } catch (DataAccessException ex) {
            log.warn("Redis unavailable during AI quota check; failing open: {}", ex.getMessage());
            return new AiQuotaDecision(
                    true, null, properties.getAiHouseholdPerMinute(), properties.getAiHouseholdPerDay(), 0
            );
        }
    }

    public AiQuotaStatus getAiDailyQuota(Long householdId) {
        ZonedDateTime now = ZonedDateTime.now(resolveZoneId());
        String dateStr = now.toLocalDate().format(DAY_FMT);
        int dailyLimit = properties.getAiHouseholdPerDay();
        int minuteLimit = properties.getAiHouseholdPerMinute();
        int used = 0;

        if (isActive()) {
            try {
                String raw = redisTemplate.opsForValue().get(aiDailyKey(householdId, now));
                if (raw != null && !raw.isBlank()) {
                    used = Math.max(0, Integer.parseInt(raw));
                }
            } catch (DataAccessException | NumberFormatException ex) {
                log.warn("Redis unavailable reading AI daily quota: {}", ex.getMessage());
            }
        }
        int remaining = Math.max(0, dailyLimit - used);
        return new AiQuotaStatus(householdId, dateStr, dailyLimit, used, remaining, minuteLimit);
    }

    /**
     * 登录态改密限流：按 userId 计数（默认 5 次 / 15 分钟），避免被窃取会话后爆破旧密码。
     */
    public void checkPasswordChangeAllowed(Long userId) {
        if (!isActive() || userId == null) {
            return;
        }
        CounterHit hit = incrementWindow(
                "stownest:rl:pwd:change:user:" + userId,
                properties.getPasswordChangeWindowSeconds()
        );
        if (hit != null && hit.count() > properties.getPasswordChangePerUser()) {
            throw new RateLimitException(
                    ErrorCode.TOO_MANY_REQUESTS,
                    "改密操作过于频繁，请稍后再试",
                    hit.ttlSeconds()
            );
        }
    }

    /**
     * 找回/重置密码限流：IP 与账号双维度计数，避免成为账号枚举与短信轰炸通道。
     */
    public void checkPasswordResetAllowed(String scope, String clientIp, String accountKey) {
        if (!isActive()) {
            return;
        }
        if (clientIp != null && !clientIp.isBlank()) {
            CounterHit ipHit = incrementWindow(
                    "stownest:rl:pwd:" + scope + ":ip:" + clientIp.trim(),
                    properties.getPasswordForgotWindowSeconds()
            );
            if (ipHit != null && ipHit.count() > properties.getPasswordForgotPerIp()) {
                throw new RateLimitException(
                        ErrorCode.TOO_MANY_REQUESTS,
                        "请求过于频繁，请稍后再试",
                        ipHit.ttlSeconds()
                );
            }
        }
        String normalizedAccount = normalizeAccount(accountKey);
        if (normalizedAccount != null) {
            CounterHit accHit = incrementWindow(
                    "stownest:rl:pwd:" + scope + ":account:" + normalizedAccount,
                    properties.getPasswordForgotWindowSeconds()
            );
            if (accHit != null && accHit.count() > properties.getPasswordForgotPerAccount()) {
                throw new RateLimitException(
                        ErrorCode.TOO_MANY_REQUESTS,
                        "请求过于频繁，请稍后再试",
                        accHit.ttlSeconds()
                );
            }
        }
    }

    public void checkTelemetryAllowed(String clientIp) {        if (!isActive() || clientIp == null || clientIp.isBlank()) {
            return;
        }
        CounterHit hit = incrementWindow(
                "stownest:rl:telemetry:ip:" + clientIp.trim(),
                60
        );
        if (hit != null && hit.count() > properties.getTelemetryIpPerMinute()) {
            throw new RateLimitException(
                    ErrorCode.TOO_MANY_REQUESTS,
                    "前端遥测上报过于频繁，请稍后再试",
                    hit.ttlSeconds()
            );
        }
    }

    /**
     * 邀请码兑换限流：按 userId 计数（默认 10 次 / 15 分钟），挡住邀请码枚举与爆破。
     * 阈值全部外部化到 stownest.rate-limit.invite-join-*。
     */
    public void checkInviteJoinAllowed(Long userId) {
        if (!isActive() || userId == null) {
            return;
        }
        CounterHit hit = incrementWindow(
                "stownest:rl:invite:join:user:" + userId,
                properties.getInviteJoinWindowSeconds()
        );
        if (hit != null && hit.count() > properties.getInviteJoinPerUser()) {
            throw new RateLimitException(
                    ErrorCode.TOO_MANY_REQUESTS,
                    "邀请码兑换尝试过于频繁，请稍后再试",
                    hit.ttlSeconds()
            );
        }
    }

    private CounterHit incrementWindow(String key, int windowSeconds) {
        try {
            @SuppressWarnings("unchecked")
            List<Object> res = redisTemplate.execute(
                    INCR_WITH_TTL_SCRIPT,
                    List.of(key),
                    String.valueOf(windowSeconds)
            );
            if (res == null || res.size() < 2) {
                return null;
            }
            return new CounterHit(toLong(res.get(0)), Math.max(1L, toLong(res.get(1))));
        } catch (DataAccessException ex) {
            log.warn("Redis unavailable updating rate limit key {}: {}", key, ex.getMessage());
            return null;
        }
    }

    private boolean isActive() {
        return properties.isEnabled() && redisTemplate != null;
    }

    private ZoneId resolveZoneId() {
        try {
            return ZoneId.of(properties.getQuotaZoneId());
        } catch (Exception ex) {
            return ZoneId.of("Asia/Shanghai");
        }
    }

    private static long secondsUntilMidnight(ZonedDateTime now) {
        ZonedDateTime nextMidnight = now.toLocalDate().plusDays(1).atStartOfDay(now.getZone());
        return Math.max(60L, Duration.between(now, nextMidnight).getSeconds());
    }

    private static String aiDailyKey(Long householdId, ZonedDateTime now) {
        return "stownest:rl:ai:hh:day:" + householdId + ":" + now.toLocalDate().format(DAY_FMT);
    }

    private static String loginFailKey(String normalizedAccount) {
        return "stownest:rl:login:fail:" + normalizedAccount;
    }

    private static String normalizeAccount(String accountKey) {
        if (accountKey == null || accountKey.isBlank()) {
            return null;
        }
        return accountKey.trim().toLowerCase(Locale.ROOT);
    }

    private static long toLong(Object val) {
        if (val instanceof Number n) {
            return n.longValue();
        }
        return Long.parseLong(String.valueOf(val));
    }

    private static int toInt(Object val) {
        return (int) toLong(val);
    }

    private static DefaultRedisScript<List> createScript(String lua) {
        DefaultRedisScript<List> script = new DefaultRedisScript<>();
        script.setScriptText(lua);
        script.setResultType(List.class);
        return script;
    }

    private record CounterHit(long count, long ttlSeconds) {
    }
}
