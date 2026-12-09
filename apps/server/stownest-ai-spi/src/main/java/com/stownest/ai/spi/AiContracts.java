package com.stownest.ai.spi;

import java.util.List;

/**
 * 纯 Java AI 端口契约：
 * - 不允许出现 Spring 或 AgentScope 类型，彻底隔离开 Jackson 2/3 与模型供应商实现。
 */
public final class AiContracts {

    private AiContracts() {
    }

    public record PhotoScanRequest(
            Long householdId,
            Long userId,
            Long compartmentId,
            String imageUrl,
            String hintText
    ) {
    }

    public record ScannedItemCandidate(
            String name,
            String category,
            String icon,
            int quantity,
            Integer suggestedExpireDays,
            boolean seasonal,
            double confidence,
            List<Double> bbox
    ) {
    }

    public record PhotoScanResult(
            String provider,
            List<ScannedItemCandidate> candidates
    ) {
    }

    public record EmbeddingResult(
            String provider,
            int dimensions,
            float[] vector
    ) {
    }

    public record StewardPlanRequest(
            Long householdId,
            Long userId,
            String userGoal
    ) {
    }

    public record StewardActionProposal(
            String actionType,
            String targetName,
            String targetPath,
            String reason
    ) {
    }

    public record StewardPlanEvent(
            String sessionId,
            String stepType,
            String summary,
            boolean requiresConfirmation,
            List<StewardActionProposal> proposals
    ) {
    }
}
