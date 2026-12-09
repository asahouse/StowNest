package com.stownest.ai.agentscope.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * AI 模块外部化配置：默认 mode=mock，后续按需开启 agentscope 对接真实多模态与管家智能体。
 */
@ConfigurationProperties(prefix = "stownest.ai")
public class AgentScopeProperties {

    private String mode = "mock";
    private String provider = "dashscope";
    private int embeddingDimensions = 1024;

    public String getMode() {
        return mode;
    }

    public void setMode(String mode) {
        this.mode = mode;
    }

    public String getProvider() {
        return provider;
    }

    public void setProvider(String provider) {
        this.provider = provider;
    }

    public int getEmbeddingDimensions() {
        return embeddingDimensions;
    }

    public void setEmbeddingDimensions(int embeddingDimensions) {
        this.embeddingDimensions = embeddingDimensions;
    }
}
