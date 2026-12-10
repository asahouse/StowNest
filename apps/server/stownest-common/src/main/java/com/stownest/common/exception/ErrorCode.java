package com.stownest.common.exception;

/**
 * 业务统一错误码与对应 HTTP 状态码。
 */
public enum ErrorCode {
    OK(200, "success"),
    BAD_REQUEST(400, "请求参数不合法"),
    UNAUTHORIZED(401, "未登录或会话已失效"),
    FORBIDDEN(403, "权限不足"),
    HOUSEHOLD_ACCESS_DENIED(403, "无权访问该屋企或家庭角色权限不足"),
    RESOURCE_NOT_FOUND(404, "目标资源不存在"),
    CONFLICT(409, "资源状态冲突，请刷新后重试"),
    PASSWORD_RESET_TOKEN_EXPIRED(410, "密码重置验证码已过期，请重新获取"),
    TOO_MANY_REQUESTS(429, "请求过于频繁，请稍后再试"),
    AI_RATE_LIMIT_MINUTE(429, "AI 识别请求过于频繁，请稍后再试"),
    AI_QUOTA_DAILY_EXHAUSTED(429, "今日屋企 AI 识别额度已用完，请明日再试"),
    AI_SERVICE_UNAVAILABLE(503, "AI 识别服务暂不可用"),
    SMS_CHANNEL_UNAVAILABLE(503, "短信通道未开通，请联系管理员"),
    INTERNAL_ERROR(500, "服务内部异常");

    private final int httpStatus;
    private final String defaultMessage;

    ErrorCode(int httpStatus, String defaultMessage) {
        this.httpStatus = httpStatus;
        this.defaultMessage = defaultMessage;
    }

    public int httpStatus() {
        return httpStatus;
    }

    public String defaultMessage() {
        return defaultMessage;
    }
}
