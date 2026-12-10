package com.stownest.api.observability;

import java.util.Locale;

/**
 * 前端遥测错误类型白名单，避免恶意高基数标签打爆 Prometheus 内存。
 */
public enum FrontendErrorKind {
    WEBGL_CONTEXT_LOST,
    WEBGL_RENDER_ERROR,
    API_ERROR,
    JS_RUNTIME,
    SSE_ERROR,
    OTHER;

    public static FrontendErrorKind normalize(String raw) {
        if (raw == null || raw.isBlank()) {
            return OTHER;
        }
        String key = raw.trim().toUpperCase(Locale.ROOT);
        if ("WEBGL".equals(key)) {
            return WEBGL_CONTEXT_LOST;
        }
        for (FrontendErrorKind kind : values()) {
            if (kind.name().equals(key)) {
                return kind;
            }
        }
        return OTHER;
    }
}
