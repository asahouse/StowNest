package com.stownest.domain.service;

import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.domain.config.AsyncExecutionConfig;
import com.stownest.domain.event.ItemEmbeddingRequestedEvent;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.util.PgVectorUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 事务提交后在 Java 21 虚拟线程中异步生成并回填 items.embedding 与 embedding_model_version，
 * 避免在核心入库 @Transactional 内等待外部 AI RTT 占满 HikariCP 连接池。
 */
@Component
public class ItemEmbeddingAsyncListener {

    private static final Logger log = LoggerFactory.getLogger(ItemEmbeddingAsyncListener.class);

    private final EmbeddingPort embeddingPort;
    private final ItemMapper itemMapper;

    public ItemEmbeddingAsyncListener(EmbeddingPort embeddingPort, ItemMapper itemMapper) {
        this.embeddingPort = embeddingPort;
        this.itemMapper = itemMapper;
    }

    @Async(AsyncExecutionConfig.VIRTUAL_TASK_EXECUTOR)
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void onItemEmbeddingRequested(ItemEmbeddingRequestedEvent event) {
        if (event == null || event.householdId() == null || event.itemId() == null) {
            return;
        }
        try {
            embedAndPersist(event.householdId(), event.itemId(), event.textForEmbedding());
        } catch (Exception ex) {
            log.warn("Async embedding update failed for item {} (household={}): {}; will retry via backfill job",
                    event.itemId(), event.householdId(), ex.getMessage());
        }
    }

    public boolean embedAndPersist(Long householdId, Long itemId, String textForEmbedding) {
        EmbeddingResult emb = embeddingPort.embedText(householdId, textForEmbedding);
        if (emb == null) {
            return false;
        }
        String literal = PgVectorUtils.toPgVectorLiteral(emb.vector());
        if (literal == null) {
            return false;
        }
        String modelVersion = resolveModelVersion(emb);
        return itemMapper.updateEmbedding(itemId, householdId, literal, modelVersion) > 0;
    }

    String resolveModelVersion(EmbeddingResult emb) {
        String version = embeddingPort.modelVersion();
        if (version != null && !version.isBlank()) {
            return version;
        }
        return (emb.provider() != null && !emb.provider().isBlank()) ? emb.provider() : "default-v1";
    }
}
