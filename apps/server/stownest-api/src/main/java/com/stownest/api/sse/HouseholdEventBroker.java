package com.stownest.api.sse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * 按 householdId 分组隔离的 SSE 事件广播中心：
 * - 30 分钟超时 + 25 秒心跳保活清理死连接；
 * - 单用户同屋企最多保留 3 个并发 SSE 连接，超出时优雅关闭最老连接。
 */
@Service
public class HouseholdEventBroker {

    private static final Logger log = LoggerFactory.getLogger(HouseholdEventBroker.class);

    public static final long EMITTER_TIMEOUT_MS = 30 * 60 * 1000L;
    public static final int MAX_USER_CONNECTIONS_PER_HOUSEHOLD = 3;

    private record ChannelUserKey(Long householdId, Long userId) {
    }

    private final Map<Long, Set<SseEmitter>> channels = new ConcurrentHashMap<>();
    private final Map<ChannelUserKey, Deque<SseEmitter>> userStreams = new ConcurrentHashMap<>();

    public SseEmitter subscribe(Long householdId) {
        return subscribe(householdId, 0L);
    }

    public SseEmitter subscribe(Long householdId, Long userId) {
        SseEmitter emitter = createEmitter();
        Set<SseEmitter> group = channels.computeIfAbsent(householdId, k -> new CopyOnWriteArraySet<>());
        Long safeUserId = userId != null ? userId : 0L;
        ChannelUserKey userKey = new ChannelUserKey(householdId, safeUserId);

        List<SseEmitter> evicted = new ArrayList<>();
        Deque<SseEmitter> deque = userStreams.computeIfAbsent(userKey, k -> new ArrayDeque<>());
        synchronized (deque) {
            while (deque.size() >= MAX_USER_CONNECTIONS_PER_HOUSEHOLD) {
                SseEmitter oldest = deque.pollFirst();
                if (oldest != null) {
                    group.remove(oldest);
                    evicted.add(oldest);
                }
            }
            deque.addLast(emitter);
            group.add(emitter);
        }

        for (SseEmitter old : evicted) {
            safeComplete(old);
        }

        emitter.onCompletion(() -> removeEmitter(householdId, userKey, emitter));
        emitter.onTimeout(() -> removeEmitter(householdId, userKey, emitter));
        emitter.onError(ex -> removeEmitter(householdId, userKey, emitter));

        try {
            emitter.send(SseEmitter.event()
                    .name("connected")
                    .data(Map.of("householdId", householdId)));
        } catch (AsyncRequestNotUsableException ex) {
            log.debug("SSE client disconnected before initial event: householdId={}, userId={}", householdId, safeUserId);
            removeEmitter(householdId, userKey, emitter);
        } catch (IOException | IllegalStateException ex) {
            log.debug("SSE initial send failed, detaching emitter: householdId={}, userId={}, msg={}",
                    householdId, safeUserId, ex.getMessage());
            removeEmitter(householdId, userKey, emitter);
        }
        return emitter;
    }

    public void broadcast(Long householdId, String eventName, Object payload) {
        Set<SseEmitter> group = channels.get(householdId);
        if (group == null || group.isEmpty()) {
            return;
        }
        for (SseEmitter emitter : group) {
            try {
                emitter.send(SseEmitter.event().name(eventName).data(payload));
            } catch (AsyncRequestNotUsableException ex) {
                log.debug("SSE stream unusable during broadcast, detaching silently: householdId={}", householdId);
                detachDeadEmitter(householdId, group, emitter);
            } catch (IOException | IllegalStateException ex) {
                log.debug("SSE broadcast failed on closed emitter, detaching silently: householdId={}, reason={}",
                        householdId, ex.getMessage());
                detachDeadEmitter(householdId, group, emitter);
            }
        }
    }

    @Scheduled(fixedRate = 25000)
    public void sendHeartbeats() {
        for (Map.Entry<Long, Set<SseEmitter>> entry : channels.entrySet()) {
            Long householdId = entry.getKey();
            Set<SseEmitter> group = entry.getValue();
            if (group == null || group.isEmpty()) {
                continue;
            }
            for (SseEmitter emitter : group) {
                try {
                    emitter.send(SseEmitter.event().comment("heartbeat"));
                } catch (AsyncRequestNotUsableException ex) {
                    log.debug("SSE stream unusable during heartbeat, detaching silently: householdId={}", householdId);
                    detachDeadEmitter(householdId, group, emitter);
                } catch (IOException | IllegalStateException ex) {
                    log.debug("SSE heartbeat failed on dead emitter, detaching silently: householdId={}, reason={}",
                            householdId, ex.getMessage());
                    detachDeadEmitter(householdId, group, emitter);
                }
            }
        }
    }

    protected SseEmitter createEmitter() {
        return new SseEmitter(EMITTER_TIMEOUT_MS);
    }

    public int activeConnectionCount() {
        return channels.values().stream().mapToInt(Set::size).sum();
    }

    /**
     * 主动踢掉某个用户在指定屋企上的全部 SSE 连接（成员被移除 / 退出 / 屋企解散时调用）。
     * 只读角色（VIEWER）降级不断线（收事件属于允许行为），但失去成员资格必须立刻断流，
     * 否则长连接会绕过成员校验继续收到家庭动态。
     */
    public int disconnectUser(Long householdId, Long userId) {
        if (householdId == null) {
            return 0;
        }
        ChannelUserKey key = new ChannelUserKey(householdId, userId != null ? userId : 0L);
        Deque<SseEmitter> deque = userStreams.remove(key);
        if (deque == null) {
            return 0;
        }
        List<SseEmitter> doomed;
        synchronized (deque) {
            doomed = List.copyOf(deque);
            deque.clear();
        }
        int closed = 0;
        for (SseEmitter emitter : doomed) {
            removeEmitter(householdId, key, emitter);
            safeComplete(emitter);
            closed++;
        }
        return closed;
    }

    public int activeUserConnectionCount(Long householdId, Long userId) {
        Deque<SseEmitter> deque = userStreams.get(new ChannelUserKey(householdId, userId != null ? userId : 0L));
        if (deque == null) {
            return 0;
        }
        synchronized (deque) {
            return deque.size();
        }
    }

    private void removeEmitter(Long householdId, ChannelUserKey userKey, SseEmitter emitter) {
        Set<SseEmitter> group = channels.get(householdId);
        if (group != null) {
            group.remove(emitter);
            if (group.isEmpty()) {
                channels.remove(householdId, group);
            }
        }
        Deque<SseEmitter> deque = userStreams.get(userKey);
        if (deque != null) {
            synchronized (deque) {
                deque.remove(emitter);
                if (deque.isEmpty()) {
                    userStreams.remove(userKey, deque);
                }
            }
        }
    }

    private void detachDeadEmitter(Long householdId, Set<SseEmitter> group, SseEmitter emitter) {
        group.remove(emitter);
        if (group.isEmpty()) {
            channels.remove(householdId, group);
        }
        for (Map.Entry<ChannelUserKey, Deque<SseEmitter>> entry : userStreams.entrySet()) {
            if (!householdId.equals(entry.getKey().householdId())) {
                continue;
            }
            Deque<SseEmitter> deque = entry.getValue();
            synchronized (deque) {
                deque.remove(emitter);
                if (deque.isEmpty()) {
                    userStreams.remove(entry.getKey(), deque);
                }
            }
        }
    }

    private static void safeComplete(SseEmitter emitter) {
        try {
            emitter.complete();
        } catch (Exception ex) {
            log.debug("Ignoring exception while completing evicted SSE emitter: {}", ex.getMessage());
        }
    }
}
