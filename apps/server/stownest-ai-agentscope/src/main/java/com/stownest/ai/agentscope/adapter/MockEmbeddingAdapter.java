package com.stownest.ai.agentscope.adapter;

import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.EmbeddingPort;

import java.nio.charset.StandardCharsets;

/**
 * 确定性本地向量生成器（阶段 0 Mock），后续切换为 AgentScope Embedding 模型写入 items.embedding。
 */
public class MockEmbeddingAdapter implements EmbeddingPort {

    private final int dimensions;

    public MockEmbeddingAdapter(int dimensions) {
        this.dimensions = dimensions;
    }

    @Override
    public EmbeddingResult embedText(Long householdId, String text) {
        float[] vec = new float[dimensions];
        byte[] bytes = (householdId + ":" + (text == null ? "" : text)).getBytes(StandardCharsets.UTF_8);
        double norm = 0.0;
        for (int i = 0; i < dimensions; i++) {
            int b = bytes.length == 0 ? i : (bytes[i % bytes.length] & 0xFF);
            float val = (float) Math.sin((b + 1) * (i + 1) * 0.017);
            vec[i] = val;
            norm += val * val;
        }
        float inv = norm > 0 ? (float) (1.0 / Math.sqrt(norm)) : 1.0f;
        for (int i = 0; i < dimensions; i++) {
            vec[i] *= inv;
        }
        return new EmbeddingResult("mock-embedding", dimensions, vec);
    }

    @Override
    public String modelVersion() {
        return "mock-embedding-v1-" + dimensions;
    }
}
