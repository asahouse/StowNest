package com.stownest.api.sse;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;

/**
 * 按 householdId 分组隔离的 SSE 事件广播中心。
 */
@Service
public class HouseholdEventBroker {

    private final Map<Long, Set<SseEmitter>> channels = new ConcurrentHashMap<>();

    public SseEmitter subscribe(Long householdId) {
        SseEmitter emitter = new SseEmitter(0L);
        Set<SseEmitter> group = channels.computeIfAbsent(householdId, k -> new CopyOnWriteArraySet<>());
        group.add(emitter);

        emitter.onCompletion(() -> group.remove(emitter));
        emitter.onTimeout(() -> group.remove(emitter));
        emitter.onError(ex -> group.remove(emitter));

        try {
            emitter.send(SseEmitter.event()
                    .name("connected")
                    .data(Map.of("householdId", householdId)));
        } catch (IOException ex) {
            group.remove(emitter);
            emitter.completeWithError(ex);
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
            } catch (IOException ex) {
                group.remove(emitter);
            }
        }
    }

    public int activeConnectionCount() {
        return channels.values().stream().mapToInt(Set::size).sum();
    }
}
