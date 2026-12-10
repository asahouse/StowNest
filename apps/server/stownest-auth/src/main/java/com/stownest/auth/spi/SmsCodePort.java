package com.stownest.auth.spi;

/**
 * 短信验证码扩展 SPI（预留接口，避免硬绑定短信通道商）。
 */
public interface SmsCodePort {

    boolean sendLoginOrRegisterCode(String phone, String scene);

    boolean verifyCode(String phone, String scene, String code);
}
