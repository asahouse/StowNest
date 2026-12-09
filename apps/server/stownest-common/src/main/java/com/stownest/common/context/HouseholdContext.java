package com.stownest.common.context;

import com.stownest.common.security.HouseholdRole;

import java.util.Optional;

/**
 * 请求级屋企上下文（由 HouseholdPermissionAspect 校验后注入并在 finally 清理，避免污染线程）。
 */
public final class HouseholdContext {

    private static final ThreadLocal<Snapshot> HOLDER = new ThreadLocal<>();

    private HouseholdContext() {
    }

    public record Snapshot(Long userId, Long householdId, HouseholdRole role) {
    }

    public static void set(Long userId, Long householdId, HouseholdRole role) {
        HOLDER.set(new Snapshot(userId, householdId, role));
    }

    public static Optional<Snapshot> current() {
        return Optional.ofNullable(HOLDER.get());
    }

    public static Long requireHouseholdId() {
        return current()
                .map(Snapshot::householdId)
                .orElseThrow(() -> new IllegalStateException("HouseholdContext is not bound to current request"));
    }

    public static Long requireUserId() {
        return current()
                .map(Snapshot::userId)
                .orElseThrow(() -> new IllegalStateException("HouseholdContext is not bound to current request"));
    }

    public static void clear() {
        HOLDER.remove();
    }
}
