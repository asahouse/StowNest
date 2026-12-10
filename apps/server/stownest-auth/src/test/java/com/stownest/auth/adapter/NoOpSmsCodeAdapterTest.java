package com.stownest.auth.adapter;

import com.stownest.auth.spi.SmsCodePort;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * PKG-01 短信通道能力判定契约：
 * - 未接入供应商时容器内注册 {@link NoOpSmsCodeAdapter}，{@code channelAvailable()==false}；
 * - 业务侧必须靠该能力标记判别（而非异常文案字符串比较），因此这里把判定行为钉死为契约。
 */
class NoOpSmsCodeAdapterTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(SmsCodeConfiguration.class);

    @Test
    @DisplayName("PKG-01 NoOp 判定：未配置供应商时 channelAvailable=false 且发送/校验恒为 false")
    void noOpAdapterReportsChannelUnavailable() {
        NoOpSmsCodeAdapter adapter = new NoOpSmsCodeAdapter();

        assertThat(adapter.channelAvailable()).isFalse();
        assertThat(adapter.sendCode("13800000001", "PASSWORD_RESET")).isFalse();
        assertThat(adapter.sendCode("13800000001", "PASSWORD_RESET", "raw-one-time-token")).isFalse();
        assertThat(adapter.sendLoginOrRegisterCode("13800000001", "LOGIN")).isFalse();
        assertThat(adapter.verifyCode("13800000001", "PASSWORD_RESET", "123456")).isFalse();
    }

    @Test
    @DisplayName("PKG-01 装配：容器内没有真实实现时回退 NoOp，且只注册一个 SmsCodePort")
    void noOpAdapterIsRegisteredWhenNoProviderExists() {
        runner.run(context -> {
            assertThat(context).hasSingleBean(SmsCodePort.class);
            assertThat(context.getBean(SmsCodePort.class)).isInstanceOf(NoOpSmsCodeAdapter.class);
            assertThat(context.getBean(SmsCodePort.class).channelAvailable()).isFalse();
        });
    }

    @Test
    @DisplayName("PKG-01 能力标记：真实供应商默认 channelAvailable=true，sendCode 默认委托登录/注册发码")
    void customProviderDefaultsToAvailableChannel() {
        var sent = new java.util.ArrayList<String>();
        SmsCodePort provider = new SmsCodePort() {
            @Override
            public boolean sendLoginOrRegisterCode(String phone, String scene) {
                sent.add(phone + ":" + scene);
                return true;
            }

            @Override
            public boolean verifyCode(String phone, String scene, String code) {
                return "123456".equals(code);
            }
        };

        assertThat(provider.channelAvailable()).isTrue();
        assertThat(provider.sendCode("13800000001", "PASSWORD_RESET")).isTrue();
        assertThat(provider.sendCode("13800000001", "PASSWORD_RESET", "raw-token")).isTrue();
        assertThat(sent).containsExactly("13800000001:PASSWORD_RESET", "13800000001:PASSWORD_RESET");
    }
}
