package com.stownest.auth.adapter;

import com.stownest.auth.spi.SmsCodePort;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * 短信通道 SPI 装配：容器内没有真实供应商实现时挂载 {@link NoOpSmsCodeAdapter}。
 */
@Configuration(proxyBeanMethods = false)
public class SmsCodeConfiguration {

    @Bean
    @ConditionalOnMissingBean(SmsCodePort.class)
    public SmsCodePort noOpSmsCodeAdapter() {
        return new NoOpSmsCodeAdapter();
    }
}
