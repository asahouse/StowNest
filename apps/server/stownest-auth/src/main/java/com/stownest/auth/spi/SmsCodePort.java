package com.stownest.auth.spi;

/**
 * 短信验证码扩展 SPI（预留接口，避免硬绑定短信通道商）。
 *
 * <p>能力探测约定：调用方必须通过 {@link #channelAvailable()} 判断通道是否真实可用，
 * 不得依赖“发送返回值/异常文案”做字符串比较。未接入供应商时容器内注册的是
 * {@code NoOpSmsCodeAdapter}，其 {@code channelAvailable()} 恒为 {@code false}，
 * 业务接口据此返回 {@code SMS_CHANNEL_UNAVAILABLE}，绝不伪装成功。
 */
public interface SmsCodePort {

    /**
     * 通道是否已配置真实供应商（默认 true，占位实现覆写为 false）。
     */
    default boolean channelAvailable() {
        return true;
    }

    /**
     * 发送验证码（找回密码等通用场景入口，默认复用登录/注册场景实现）。
     */
    default boolean sendCode(String phone, String scene) {
        return sendLoginOrRegisterCode(phone, scene);
    }

    /**
     * 发送验证码，并携带一次性业务令牌（如密码重置令牌）供通道拼接进短信正文。
     * 原始令牌只在此处交给通道，数据库仅保存其 SHA-256 摘要。
     */
    default boolean sendCode(String phone, String scene, String oneTimeToken) {
        return sendCode(phone, scene);
    }

    boolean sendLoginOrRegisterCode(String phone, String scene);

    boolean verifyCode(String phone, String scene, String code);
}
