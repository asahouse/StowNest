package com.stownest.domain.event;

/**
 * 物品入库/修改提交后触发的异步向量生成领域事件。
 */
public record ItemEmbeddingRequestedEvent(
        Long householdId,
        Long itemId,
        String textForEmbedding
) {
}
