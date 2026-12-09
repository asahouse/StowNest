package com.stownest.ai.agentscope.config;

import com.stownest.ai.agentscope.adapter.MockEmbeddingAdapter;
import com.stownest.ai.agentscope.adapter.MockStewardAgentAdapter;
import com.stownest.ai.agentscope.adapter.MockVisionScanAdapter;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.ai.spi.StewardAgentPort;
import com.stownest.ai.spi.VisionScanPort;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * 手动 Spring Boot 4 装配类（不依赖 AgentScope 旧 Boot 3 自动装配 Starter）。
 * 后续切换 stownest.ai.mode=agentscope 时，在此补充基于 ReActAgent / Model 的真实 Bean。
 */
@Configuration
@EnableConfigurationProperties(AgentScopeProperties.class)
public class AgentScopeAiConfiguration {

    @Bean
    @ConditionalOnMissingBean(VisionScanPort.class)
    public VisionScanPort visionScanPort() {
        return new MockVisionScanAdapter();
    }

    @Bean
    @ConditionalOnMissingBean(EmbeddingPort.class)
    public EmbeddingPort embeddingPort(AgentScopeProperties properties) {
        return new MockEmbeddingAdapter(properties.getEmbeddingDimensions());
    }

    @Bean
    @ConditionalOnMissingBean(StewardAgentPort.class)
    public StewardAgentPort stewardAgentPort() {
        return new MockStewardAgentAdapter();
    }
}
