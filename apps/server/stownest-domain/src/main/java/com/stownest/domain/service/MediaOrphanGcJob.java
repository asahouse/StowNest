package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.MediaAssetMapper;
import com.stownest.domain.spi.MediaObjectStoragePort;
import com.stownest.domain.spi.MediaObjectStoragePort.StoredObjectInfo;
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
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * RustFS/S3 三段式孤儿媒体定期 GC 任务：
 * 1) 每日清理 tmp/ 下超过 24h 的未认领临时上传对象（兼容 RustFS Lifecycle 双保险）；
 * 2) 每日批量 DeleteObjects 清理超过 72h 宽限期的 DELETED 媒体对象（兼容 WAL PITR 窗口）；
 * 3) 使用 Redis SET NX EX 分布式锁 + Lua 原子令牌释放防止多节点并发重复清理。
 */
@Component
public class MediaOrphanGcJob {

    private static final Logger log = LoggerFactory.getLogger(MediaOrphanGcJob.class);

    public static final String TMP_GC_LOCK_KEY = "stownest:lock:media-gc:tmp";
    public static final String DELETED_GC_LOCK_KEY = "stownest:lock:media-gc:deleted";
    private static final int MAX_BATCHES_PER_RUN = 20;

    private static final DefaultRedisScript<Long> UNLOCK_SCRIPT = createUnlockScript();

    private final MediaAssetMapper mediaAssetMapper;
    private final MediaObjectStoragePort storagePort;
    private final StringRedisTemplate redisTemplate;
    private final boolean enabled;
    private final long tmpRetentionHours;
    private final long deletedGraceHours;
    private final int batchSize;
    private final long lockTtlSeconds;

    @Autowired
    public MediaOrphanGcJob(
            MediaAssetMapper mediaAssetMapper,
            @Autowired(required = false) MediaObjectStoragePort storagePort,
            @Autowired(required = false) StringRedisTemplate redisTemplate,
            @Value("${stownest.media.gc.enabled:true}") boolean enabled,
            @Value("${stownest.media.gc.tmp-retention-hours:24}") long tmpRetentionHours,
            @Value("${stownest.media.gc.deleted-grace-hours:72}") long deletedGraceHours,
            @Value("${stownest.media.gc.batch-size:200}") int batchSize,
            @Value("${stownest.media.gc.lock-ttl-seconds:600}") long lockTtlSeconds
    ) {
        this.mediaAssetMapper = mediaAssetMapper;
        this.storagePort = storagePort;
        this.redisTemplate = redisTemplate;
        this.enabled = enabled;
        this.tmpRetentionHours = Math.max(1L, tmpRetentionHours);
        this.deletedGraceHours = Math.max(24L, deletedGraceHours);
        this.batchSize = Math.min(Math.max(1, batchSize), 1000);
        this.lockTtlSeconds = Math.max(30L, lockTtlSeconds);
    }

    @Scheduled(cron = "${stownest.media.gc.tmp-cron:0 40 3 * * *}")
    public int cleanupExpiredTmpObjects() {
        if (!enabled) {
            return 0;
        }
        String token = UUID.randomUUID().toString();
        if (!tryAcquireLock(TMP_GC_LOCK_KEY, token)) {
            log.debug("TMP media GC skipped: lock already held");
            return 0;
        }
        try {
            Instant cutoff = Instant.now().minus(Duration.ofHours(tmpRetentionHours));
            Set<String> candidateKeys = new LinkedHashSet<>();

            List<MediaAssetEntity> expiredDbRows = mediaAssetMapper.findExpiredTmpAssets(cutoff, batchSize);
            if (expiredDbRows != null) {
                for (MediaAssetEntity row : expiredDbRows) {
                    if (row.getObjectKey() != null && !row.getObjectKey().isBlank()) {
                        candidateKeys.add(row.getObjectKey());
                    }
                }
            }

            if (storagePort != null) {
                List<StoredObjectInfo> s3Objects = storagePort.listObjectsOlderThan("tmp/", cutoff, batchSize);
                if (s3Objects != null) {
                    for (StoredObjectInfo info : s3Objects) {
                        if (info.objectKey() != null && !info.objectKey().isBlank()) {
                            candidateKeys.add(info.objectKey());
                        }
                    }
                }
            }

            if (candidateKeys.isEmpty()) {
                return 0;
            }

            List<String> keysToDelete = List.copyOf(candidateKeys);
            List<String> deletedKeys = storagePort != null
                    ? storagePort.deleteObjects(keysToDelete)
                    : keysToDelete;
            if (deletedKeys != null && !deletedKeys.isEmpty()) {
                mediaAssetMapper.delete(
                        new LambdaQueryWrapper<MediaAssetEntity>()
                                .eq(MediaAssetEntity::getStatus, MediaAssetDomainService.STATUS_TMP)
                                .in(MediaAssetEntity::getObjectKey, deletedKeys)
                );
                log.info("Cleaned up {} expired tmp/ media object(s) older than {}h",
                        deletedKeys.size(), tmpRetentionHours);
                return deletedKeys.size();
            }
            return 0;
        } finally {
            releaseLock(TMP_GC_LOCK_KEY, token);
        }
    }

    @Scheduled(cron = "${stownest.media.gc.deleted-cron:0 0 4 * * *}")
    public int cleanupExpiredDeletedObjects() {
        if (!enabled) {
            return 0;
        }
        String token = UUID.randomUUID().toString();
        if (!tryAcquireLock(DELETED_GC_LOCK_KEY, token)) {
            log.debug("DELETED media GC skipped: lock already held");
            return 0;
        }
        try {
            Instant cutoff = Instant.now().minus(Duration.ofHours(deletedGraceHours));
            int totalDeleted = 0;

            for (int batch = 0; batch < MAX_BATCHES_PER_RUN; batch++) {
                List<MediaAssetEntity> expired = mediaAssetMapper.findExpiredDeletedAssets(cutoff, batchSize);
                if (expired == null || expired.isEmpty()) {
                    break;
                }
                List<String> keys = expired.stream()
                        .map(MediaAssetEntity::getObjectKey)
                        .filter(k -> k != null && !k.isBlank())
                        .distinct()
                        .toList();
                if (keys.isEmpty()) {
                    break;
                }
                List<String> deletedKeys = storagePort != null ? storagePort.deleteObjects(keys) : keys;
                if (deletedKeys == null || deletedKeys.isEmpty()) {
                    break;
                }
                mediaAssetMapper.delete(
                        new LambdaQueryWrapper<MediaAssetEntity>()
                                .eq(MediaAssetEntity::getStatus, MediaAssetDomainService.STATUS_DELETED)
                                .in(MediaAssetEntity::getObjectKey, deletedKeys)
                );
                totalDeleted += deletedKeys.size();
                if (expired.size() < batchSize) {
                    break;
                }
            }

            if (totalDeleted > 0) {
                log.info("Cleaned up {} DELETED media object(s) past {}h WAL grace period",
                        totalDeleted, deletedGraceHours);
            }
            return totalDeleted;
        } finally {
            releaseLock(DELETED_GC_LOCK_KEY, token);
        }
    }

    private boolean tryAcquireLock(String key, String token) {
        if (redisTemplate == null) {
            return true;
        }
        try {
            Boolean acquired = redisTemplate.opsForValue()
                    .setIfAbsent(key, token, Duration.ofSeconds(lockTtlSeconds));
            return Boolean.TRUE.equals(acquired);
        } catch (DataAccessException ex) {
            log.warn("Redis unavailable acquiring lock {}: {}", key, ex.getMessage());
            return false;
        }
    }

    private void releaseLock(String key, String token) {
        if (redisTemplate == null) {
            return;
        }
        try {
            redisTemplate.execute(UNLOCK_SCRIPT, List.of(key), token);
        } catch (DataAccessException ex) {
            log.debug("Redis unavailable releasing lock {}: {}", key, ex.getMessage());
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
