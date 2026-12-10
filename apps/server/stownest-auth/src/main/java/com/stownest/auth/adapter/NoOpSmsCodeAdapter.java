package com.stownest.auth.adapter;

import com.stownest.auth.spi.SmsCodePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.stereotype.Component;

/**
 * 短信验证码默认占位实现（未接入真实短信供应商时安全降级）。
 */
@Component
@ConditionalOnMissingBean(SmsCodePort.class)
public class NoOpSmsCodeAdapter implements SmsCodePort {

    private static final Logger log = LoggerFactory.getLogger(NoOpSmsCodeAdapter.class);

    @Override
    public boolean sendLoginOrRegisterCode(String phone, String scene) {
        log.debug("SmsCodePort is not configured; skipping send for scene={}", scene);
        return false;
    }

    @Override
    public boolean verifyCode(String phone, String scene, String code) {
        log.debug("SmsCodePort is not configured; rejecting verification for scene={}", scene);
        return false;
    }
}
