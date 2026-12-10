package com.stownest.auth.adapter;

import com.stownest.auth.spi.SmsCodePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 短信验证码默认占位实现（未接入真实短信供应商时安全降级）。
 *
 * <p>{@link #channelAvailable()} 恒为 {@code false}：业务侧据此显式返回
 * “短信通道未开通”错误，避免出现“接口 200 但验证码永远收不到”的假成功。
 *
 * <p>该实现由 {@link SmsCodeConfiguration} 以 {@code @ConditionalOnMissingBean} 注册，
 * 不做类级 {@code @Component} 扫描（容器启动早期才能可靠判定条件）。
 */
public class NoOpSmsCodeAdapter implements SmsCodePort {

    private static final Logger log = LoggerFactory.getLogger(NoOpSmsCodeAdapter.class);

    @Override
    public boolean channelAvailable() {
        return false;
    }

    @Override
    public boolean sendLoginOrRegisterCode(String phone, String scene) {
        log.debug("SmsCodePort is not configured; skipping send for scene={}", scene);
        return false;
    }

    @Override
    public boolean sendCode(String phone, String scene, String oneTimeToken) {
        log.debug("SmsCodePort is not configured; skipping send for scene={}", scene);
        return false;
    }

    @Override
    public boolean verifyCode(String phone, String scene, String code) {
        log.debug("SmsCodePort is not configured; rejecting verification for scene={}", scene);
        return false;
    }
}
