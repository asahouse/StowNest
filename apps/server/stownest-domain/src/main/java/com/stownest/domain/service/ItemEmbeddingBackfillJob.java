package com.stownest.domain.service;

import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.util.PgVectorUtils;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.util.List;
import java.util.UUID;

/**
 * 幂等定时向量补偿回填任务：
 * - 分批扫描 embedding IS NULL 或 embedding_model_version 与当前版本不一致的条目（单批 <= 50）；
 * - 通过 Redis SET NX EX 分布式锁防止多实例重复执行，并在 finally 用 Lua 原子校验令牌释放锁。
 */
@Component
public class ItemEmbeddingBackfillJob {

    private static final Logger log = LoggerFactory.getLogger(ItemEmbeddingBackfillJob.class);
    public static final String LOCK_KEY = "stownest:lock:embedding-backfill";
    public static final int MAX_BATCH_SIZE = 50;

    private static final DefaultRedisScript<Long> UNLOCK_SCRIPT = createUnlockScript();

    private final ItemMapper itemMapper;
    private final EmbeddingPort embeddingPort;
    private final StringRedisTemplate redisTemplate;
    private final boolean enabled;
    private final int batchSize;
    private final long lockTtlSeconds;

    @Autowired
    public ItemEmbeddingBackfillJob(
            ItemMapper itemMapper,
            EmbeddingPort embeddingPort,
            @Autowired(required = false) StringRedisTemplate redisTemplate,
            @Value("${stownest.embedding.backfill.enabled:true}") boolean enabled,
            @Value("${stownest.embedding.backfill.batch-size:50}") int batchSize,
            @Value("${stownest.embedding.backfill.lock-ttl-seconds:300}") long lockTtlSeconds
    ) {
        this.itemMapper = itemMapper;
        this.embeddingPort = embeddingPort;
        this.redisTemplate = redisTemplate;
        this.enabled = enabled;
        this.batchSize = Math.min(Math.max(1, batchSize), MAX_BATCH_SIZE);
        this.lockTtlSeconds = Math.max(30L, lockTtlSeconds);
    }

    @Scheduled(fixedDelayString = "${stownest.embedding.backfill.fixed-delay-ms:60000}")
    public int backfillMissingEmbeddings() {
        if (!enabled) {
            return 0;
        }
        String lockToken = UUID.randomUUID().toString();
        if (!tryAcquireLock(lockToken)) {
            log.debug("Embedding backfill skipped: distributed lock already held");
            return 0;
        }
        try {
            String currentModelVersion = resolveCurrentModelVersion();
            List<ItemEntity> pending = itemMapper.findItemsNeedingEmbeddingBackfill(currentModelVersion, batchSize);
            if (pending == null || pending.isEmpty()) {
                return 0;
            }
            int updated = 0;
            for (ItemEntity item : pending) {
                if (item.getId() == null || item.getHouseholdId() == null) {
                    continue;
                }
                try {
                    String text = (item.getName() == null ? "" : item.getName())
                            + " "
                            + (item.getCategory() == null ? "" : item.getCategory());
                    EmbeddingResult emb = embeddingPort.embedText(item.getHouseholdId(), text.trim());
                    String literal = emb != null ? PgVectorUtils.toPgVectorLiteral(emb.vector()) : null;
                    if (literal != null) {
                        int rows = itemMapper.updateEmbedding(
                                item.getId(), item.getHouseholdId(), literal, currentModelVersion);
                        if (rows > 0) {
                            updated++;
                        }
                    }
                } catch (Exception ex) {
                    log.warn("Failed to backfill embedding for item {} (household={}): {}",
                            item.getId(), item.getHouseholdId(), ex.getMessage());
                }
            }
            if (updated > 0) {
                log.info("Backfilled embeddings for {} item(s) using model {}", updated, currentModelVersion);
            }
            return updated;
        } finally {
            releaseLock(lockToken);
        }
    }

    private String resolveCurrentModelVersion() {
        String v = embeddingPort.modelVersion();
        return (v != null && !v.isBlank()) ? v : "default-v1";
    }

    private boolean tryAcquireLock(String lockToken) {
        if (redisTemplate == null) {
            return true;
        }
        try {
            Boolean acquired = redisTemplate.opsForValue()
                    .setIfAbsent(LOCK_KEY, lockToken, Duration.ofSeconds(lockTtlSeconds));
            return Boolean.TRUE.equals(acquired);
        } catch (DataAccessException ex) {
            log.warn("Redis unavailable acquiring embedding backfill lock; skipping run: {}", ex.getMessage());
            return false;
        }
    }

    private void releaseLock(String lockToken) {
        if (redisTemplate == null) {
            return;
        }
        try {
            redisTemplate.execute(UNLOCK_SCRIPT, List.of(LOCK_KEY), lockToken);
        } catch (DataAccessException ex) {
            log.debug("Redis unavailable releasing embedding backfill lock: {}", ex.getMessage());
        }
    }

    private static DefaultRedisScript<Long> createUnlockScript() {
        DefaultRedisScript<Long> script = new DefaultRedisScript<>();
        script.setScriptText("""
                if redis.call('get', KEYS[1]) == ARGV[1] then
                    return redis.call('del', KEYS[1])
                end
                return 0
                """);
        script.setResultType(Long.class);
        return script;
    }
}
